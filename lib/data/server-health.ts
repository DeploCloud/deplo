import "server-only";

import {
  and,
  type AnyColumn,
  eq,
  isNotNull,
  isNull,
  or,
  sql,
} from "drizzle-orm";

import { type DbTx, getDb } from "../db/client";
import { servers as serversTable } from "../db/schema/control-plane/servers";
import { openAgent } from "../infra/agent-client/connect";
import { HEALTH_HELLO_TIMEOUT_MS } from "../infra/agent-client/deadlines";
import { AgentUnreachableError } from "../infra/agent-client/errors";
import { LINK_WAIT_MS } from "../infra/agent-link/protocol";
import {
  currentLink,
  hasLinked,
  linkMayCome,
  onAgentLink,
  serverAnswers,
} from "../infra/agent-link/registry";
import {
  classifyServerHealth,
  HEALTH_MESSAGES,
  type ServerHealth,
} from "../infra/server-health";
import { requireInstanceAdmin } from "../membership";
import { dispatchServerAlert } from "../notify/dispatch";
import { localized } from "../notify/text";
import { nowIso } from "../ids";
import { userError } from "../i18n/user-error";
import { instanceFrozen } from "./deplo-move/freeze";
import { recordAgentHello } from "./servers/agent-capabilities";
import { markServerSeen, observedTraefik } from "./servers/agent-handshake";
import { panelHostname } from "./servers/panel-address";
import {
  AGENT_REINSTALL_MESSAGE,
  cantReachDeploMessage,
} from "../agent-reachability";
import type { createTranslator } from "next-intl";
import type { Messages } from "../i18n/catalog";
import { agentReach } from "../version";
import { getServerById, listAllServers } from "./servers/roster";
import type { HelloResponse } from "../agent/gen/agent";
import type { Server } from "../types/server";

const THROTTLE_MS = 15_000;
const FORCE_FLOOR_MS = 5_000;
const PROBE_DEADLINE_MS = 3_500;

const inFlight = new Map<string, Promise<Server | null>>();

class ProbeTimeout extends Error {}

function withDeadline<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new ProbeTimeout("health probe timed out")),
      ms,
    );
  });
  return Promise.race([p.finally(() => clearTimeout(timer)), timeout]);
}

const HAS_LIVE_AGENT = and(
  isNotNull(serversTable.agentCertFingerprint),
  sql`${serversTable.agentCertFingerprint} <> ''`,
);

export async function claimProbe(id: string, force: boolean): Promise<boolean> {
  const now = nowIso();
  const window = force ? FORCE_FLOOR_MS : THROTTLE_MS;
  const cutoff = new Date(Date.now() - window).toISOString();
  const stale = (col: AnyColumn) => or(isNull(col), sql`${col} < ${cutoff}`);
  const claimed = await getDb()
    .update(serversTable)
    .set({ statusProbedAt: now })
    .where(
      and(
        eq(serversTable.id, id),
        HAS_LIVE_AGENT,
        stale(serversTable.statusProbedAt),
        stale(serversTable.statusCheckedAt),
      ),
    )
    .returning({ id: serversTable.id });
  return claimed.length > 0;
}

export async function recordServerHealth(
  id: string,
  verdict: ServerHealth,
  observedAt: string,
): Promise<void> {
  try {
    // Every writer's offline is worded here, by what brings the server back.
    const server =
      verdict.status === "offline" ? await getServerById(id) : null;
    const health = server
      ? { ...verdict, message: await offlineAdvice(server) }
      : verdict;
    const eligible = and(
      eq(serversTable.id, id),
      HAS_LIVE_AGENT,
      or(
        isNull(serversTable.statusCheckedAt),
        sql`${serversTable.statusCheckedAt} <= ${observedAt}`,
      ),
    );
    const writeHealth = (db: Pick<DbTx, "update">) =>
      db
        .update(serversTable)
        .set({
          status: health.status,
          statusMessage: health.message,
          statusCheckedAt: observedAt,
          ...(health.status === "online" || health.status === "warning"
            ? { lastSeenAt: observedAt }
            : {}),
        })
        .where(eligible)
        .returning({ name: serversTable.name });

    const db = getDb();
    const [alert] =
      health.status === "online"
        ? await db.transaction(async (tx) => {
            const [previous] = await tx
              .select({ status: serversTable.status })
              .from(serversTable)
              .where(eligible)
              .for("update");
            if (!previous) return [];
            const written = await writeHealth(tx);
            return previous.status === "offline" ? written : [];
          })
        : await writeHealth(db);

    if (alert) alertServerHealth(id, alert.name, health);
  } catch (e) {
    console.error("[deplo] recordServerHealth failed:", e);
  }
}

/** The one verdict on a server's Hello, which every health writer asks; every Hello rides its link (ADR-0040). */
export function healthFromHello(
  server: Server,
  hello: HelloResponse,
): ServerHealth {
  return classifyServerHealth(hello, null, { storageOnly: server.storageOnly });
}

function alertServerHealth(
  id: string,
  name: string,
  health: ServerHealth,
): void {
  if (health.status === "provisioning") return;
  const dedupe = { id: `server:${id}`, state: health.status };
  const [key, copy] = (
    {
      online: ["server_online", "servers.online"],
      warning: ["server_unmanageable", "servers.unmanageable"],
      offline: ["server_offline", "servers.offline"],
      error: ["server_trust_changed", "servers.refused"],
    } as const
  )[health.status];
  dispatchServerAlert(id, {
    key,
    ...localized((t) => ({
      title: t(`${copy}.title`, { name }),
      // The server's own words win; online has none worth repeating.
      body: (health.status !== "online" && health.message) || t(`${copy}.body`),
    })),
    dedupe,
    path: "/settings/servers",
  });
}

// Never a dial: no link past the grace is offline, and a Hello over the link says the rest (ADR-0040).
async function probeServer(
  server: Server,
  force: boolean,
): Promise<Server | null> {
  if (!(await claimProbe(server.id, force))) return null;
  const observedAt = nowIso();
  const link = linkState(server.id);
  // Inside the grace the link may be on its way back; if not, its timer writes offline.
  if (link === "waiting") return null;
  let hello: HelloResponse | null = null;
  let health: ServerHealth = LINK_OFFLINE;
  if (link === "linked") {
    try {
      hello = await withDeadline(askHello(server.id), PROBE_DEADLINE_MS);
    } catch (e) {
      // Only a missing link means offline: a Hello lost on a live one settles nothing.
      if (e instanceof ProbeTimeout || e instanceof AgentUnreachableError)
        return null;
      console.error(`[deplo] health probe for ${server.name}: ${String(e)}`);
      health = classifyServerHealth(null, e);
    }
    if (hello) health = healthFromHello(server, hello);
  }
  // No deploy guard: a build streams over the link, so none is running while it is gone.
  await recordServerHealth(server.id, health, observedAt);
  if (hello)
    await markServerSeen(server.id, hello.agentVersion, observedTraefik(hello));
  return getServerById(server.id);
}

// Ungated: health is about reachability, an unusable agent still answers.
async function askHello(serverId: string): Promise<HelloResponse> {
  const conn = await openAgent(serverId);
  try {
    return await conn.hello(HEALTH_HELLO_TIMEOUT_MS);
  } finally {
    conn.close();
  }
}

async function probeCoalesced(server: Server, force: boolean): Promise<Server> {
  const existing = inFlight.get(server.id);
  if (existing) return (await existing) ?? server;

  const run = probeServer(server, force).catch((e) => {
    console.error(`[deplo] health probe for ${server.name} failed:`, e);
    return null;
  });
  inFlight.set(server.id, run);
  try {
    return (await run) ?? server;
  } finally {
    inFlight.delete(server.id);
  }
}

function isProbeable(server: Server): boolean {
  return Boolean(server.agent?.certFingerprint);
}

export async function checkServerHealth(
  id: string,
  opts: { force?: boolean } = {},
): Promise<Server> {
  await requireInstanceAdmin();
  return probeServerHealth(id, opts);
}

// Ungated: for a caller that already holds the server, like a migration run checking its own.
export async function probeServerHealth(
  id: string,
  opts: { force?: boolean } = {},
): Promise<Server> {
  const server = await getServerById(id);
  if (!server) throw userError("apps.server.notFound");
  if (!isProbeable(server)) return server;
  return probeCoalesced(server, opts.force ?? false);
}

export async function checkAllServerHealth(
  opts: { force?: boolean } = {},
): Promise<Server[]> {
  await requireInstanceAdmin();
  const servers = await listAllServers();
  return Promise.all(
    servers.map((s) =>
      isProbeable(s) ? probeCoalesced(s, opts.force ?? false) : s,
    ),
  );
}

const LINK_OFFLINE: ServerHealth = {
  status: "offline",
  message: HEALTH_MESSAGES.offline,
};

/** What an offline server is told to check: what brings it back, never a machine that is off when it never connected (ADR-0041). */
export async function offlineAdvice(server: Server): Promise<string> {
  const reach = server.agent?.certFingerprint ? agentReach(server) : "usable";
  if (reach === "reinstall") return AGENT_REINSTALL_MESSAGE;
  if (reach === "unlinked") return cantReachDeploMessage(await panelHost());
  return HEALTH_MESSAGES.offline;
}

type ServerWords = ReturnType<typeof createTranslator<Messages, "servers">>;

/** The same advice in the reader's language, for a page. */
export async function offlineAdviceIn(
  t: ServerWords,
  server: Server,
): Promise<string> {
  const reach = server.agent?.certFingerprint ? agentReach(server) : "usable";
  if (reach === "reinstall") return t("agent.reinstallTip");
  if (reach !== "unlinked") return t("health.offlineAdvice");
  const host = await panelHost();
  return host ? t("agent.cantReachAtTip", { host }) : t("agent.cantReachTip");
}

const panelHost = () => panelHostname().catch(() => null);

interface LinkWatch {
  off: (() => void) | null;
  graceMs: number;
  gone: Map<string, { since: number; timer: ReturnType<typeof setTimeout> }>;
}

// On globalThis like the registry it listens to: one subscription per process.
const WATCH_KEY = Symbol.for("deplo.server-health.link-watch");
const slot = globalThis as unknown as { [WATCH_KEY]?: LinkWatch };
const watch: LinkWatch = (slot[WATCH_KEY] ??= {
  off: null,
  graceMs: LINK_WAIT_MS,
  gone: new Map(),
});

/** A linked server's status follows its agent link (ADR-0040). Start it before the link door opens. */
export function startServerLinkStatus(opts: { graceMs?: number } = {}): void {
  if (watch.off) return;
  watch.graceMs = opts.graceMs ?? LINK_WAIT_MS;
  watch.off = onAgentLink((e) => {
    if (e.type === "down") return linkWentAway(e.serverId);
    void linkCameBack(e.serverId, e.hello);
  });
}

export function stopServerLinkStatus(): void {
  watch.off?.();
  watch.off = null;
  for (const { timer } of watch.gone.values()) clearTimeout(timer);
  watch.gone.clear();
}

type LinkState = "linked" | "waiting" | "offline";

/** How a server stands, read off its agent link without a dial. */
function linkState(serverId: string): LinkState {
  // A link nothing was heard on is a server that stopped answering, before its socket is cut.
  if (currentLink(serverId))
    return serverAnswers(serverId) === false ? "offline" : "linked";
  const gone = watch.gone.get(serverId);
  if (gone)
    return Date.now() - gone.since >= watch.graceMs ? "offline" : "waiting";
  // Right after the panel starts, the fleet is still relinking.
  return linkMayCome(serverId) ? "waiting" : "offline";
}

function linkWentAway(serverId: string): void {
  const timer = setTimeout(() => void linkStayedAway(serverId), watch.graceMs);
  timer.unref();
  watch.gone.set(serverId, { since: Date.now(), timer });
}

// Status writes are background work: none while a Deplo move has the instance frozen.
async function linkStayedAway(serverId: string): Promise<void> {
  const observedAt = nowIso();
  if (!hasLinked(serverId) || currentLink(serverId)) return;
  if (await instanceFrozen()) return;
  await recordServerHealth(serverId, LINK_OFFLINE, observedAt);
}

// The door's verifying Hello is the live Hello the probe would ask for.
async function linkCameBack(
  serverId: string,
  hello: HelloResponse,
): Promise<void> {
  clearTimeout(watch.gone.get(serverId)?.timer);
  watch.gone.delete(serverId);
  const observedAt = nowIso();
  if (await instanceFrozen()) return;
  const server = await getServerById(serverId).catch(() => null);
  if (!server) return;
  await recordServerHealth(
    serverId,
    healthFromHello(server, hello),
    observedAt,
  );
  await markServerSeen(serverId, hello.agentVersion, observedTraefik(hello));
  await recordAgentHello(serverId, hello.agentVersion, hello.capabilities);
  // What waited for it (a deleted App's copies) is torn down at the next drain, not after the backoff.
  const { teardownsDueNow } = await import("./teardown-queue");
  await teardownsDueNow(serverId).catch(() => {});
}
