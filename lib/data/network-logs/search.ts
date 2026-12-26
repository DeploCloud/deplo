import "server-only";

import { and, eq, gte, inArray, isNull, lte, ne, or } from "drizzle-orm";

import type {
  AccessRow,
  ConnectionRow,
  ReadServerLogRequest,
} from "../../agent/gen/server_logs";
import { actorName } from "../../auth/current-user";
import { getDb } from "../../db/client";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import {
  ipAssignments,
  serverIpAddresses,
} from "../../db/schema/control-plane/network";
import {
  canonicalHost,
  clientKeyAddress,
  parseHostAddress,
} from "../../host-address";
import { isInside } from "../../infra/ip-subnet";
import { activityText } from "../../i18n/activity-text";
import { userError } from "../../i18n/user-error";
import { readAgent } from "../../infra/agent-client/connect";
import { HEALTH_HELLO_TIMEOUT_MS } from "../../infra/agent-client/deadlines";
import {
  AgentNeedsReinstallError,
  AgentOutdatedError,
} from "../../infra/agent-client/errors";
import {
  ACCESS_LOG_CAPABILITY,
  EGRESS_LOG_CAPABILITY,
  HOST_ADDRESSES_CAPABILITY,
} from "../../infra/agent-client/hello-capabilities";
import { serverAnswers } from "../../infra/agent-link/registry";
import { requireInstanceAdmin } from "../../membership";
import type { Server } from "../../types/server";
import { recordActivity } from "../activity";
import { isHostingProfile } from "../hosting/profile";
import { cleanPoolAddress } from "../ip-pool/pool";
import { subnetsOn } from "../ip-pool/subnet-rules";
import { withKeyedLock } from "../keyed-mutex";
import { serverAddresses, type ServerAddresses } from "../servers/addresses";
import { listAllServers } from "../servers/roster";
import {
  holdCovers,
  tagConnections,
  tagVisits,
  type Hold,
  type Owner,
} from "./owners";

export const MAX_ROWS = 1000;
// A page stops after 200,000 rows read: twice a log at its 10 GB ceiling. SEARCH_MS is the limit met first.
export const MAX_PAGES = 1000;
export const SEARCH_MS = 60_000;
const PAGE_ROWS = 5000;
const MAX_WINDOW_MINUTES = 24 * 60;
// Read first, so a search that is cut still holds what happened around the time asked.
const NEAR_MS = 60_000;

export interface NetworkLogSearch {
  /** An address of one of the servers, never a visitor's. */
  ip: string;
  at: string;
  /** Minutes before and after `at`. */
  windowMinutes: number;
  /** The port connected to. */
  port?: number | null;
  /** The address connected to. */
  destination?: string | null;
  /** With a host or a visitor the visits are read; connections are read without them, or with a port or a destination. */
  host?: string | null;
  visitor?: string | null;
}

export interface NetworkLogRow {
  at: string;
  serverName: string;
  protocol?: string;
  sourceIp?: string;
  sourcePort?: number;
  egressIp?: string;
  destinationIp?: string;
  destinationPort?: number;
  container?: string;
  network?: string;
  visitorIp?: string;
  method?: string;
  host?: string;
  path?: string;
  status?: number;
  bytes?: number;
  durationMs?: number;
  router?: string;
}

export interface NetworkLogMatch extends Owner {
  /** Its name then, for a team deleted since; null when nothing kept it. */
  teamName: string | null;
  /** Null: the team was deleted. */
  teamSlug: string | null;
  nowTeamName: string | null;
  /** From when to when the address was this team's alone; until null: it still is. */
  since: string | null;
  until: string | null;
  rows: NetworkLogRow[];
}

/** stopped: it answered, then no more, so its rows are only some. */
export type NotReadReason = "offline" | "stopped" | "outdated" | "removed";

interface NamedServer {
  serverId: string;
  serverName: string;
}

export interface NetworkLogResult {
  /** Who had the address at the time asked comes first. */
  matches: NetworkLogMatch[];
  /** How many servers had the address in the window, or have it today. */
  searched: number;
  /** With none searched: those that could not say whether they have the address. */
  unreachable: (NamedServer & { reason: NotReadReason })[];
  /** Their logs do not cover the whole window. */
  incomplete: NamedServer[];
  /** Their server agent could not keep every row of the days searched, maybe not in this window. */
  lost: NamedServer[];
  /** The log reached its ceiling and dropped days the settings still keep. */
  trimmed: NamedServer[];
  /** They do not have the address on themselves, so their log cannot be searched by it. */
  unseen: NamedServer[];
  /** The address joined their pool after the window: it may have been elsewhere then. */
  addedLater: NamedServer[];
  /** The search's time ended before any of their log was read. */
  unread: NamedServer[];
  /** There is more than was read; the rows are the nearest to the time asked. */
  truncated: boolean;
}

export async function searchNetworkLogs(
  input: NetworkLogSearch,
): Promise<NetworkLogResult> {
  await requireInstanceAdmin();
  return runNetworkLogSearch(input, { actor: await actorName() });
}

/**
 * Ungated, for the hosting engine too: the caller holds its own gate. `teamId` is not recorded: its members would read it.
 * `ms` is for a caller with less time than SEARCH_MS: it gets what was read by then.
 */
export async function runNetworkLogSearch(
  input: NetworkLogSearch,
  opts: { actor: string; teamId?: string; ms?: number },
): Promise<NetworkLogResult> {
  if (!(await isHostingProfile()))
    throw userError("servers.networkLogs.hostingOnly");
  const q = clean(input);
  await recordActivity(
    "instance",
    activityText("instance.networkLogSearch", {
      what: [q.ip, q.destination, q.port, q.host].filter(Boolean).join(" · "),
      // Kept for a year: a visitor's address has no place there.
      visitor: q.visitor ? "yes" : "no",
      from: minute(q.from),
      to: minute(q.to),
    }),
    opts.actor,
  );

  const [rows, held, servers, subnets] = await Promise.all([
    getDb()
      .select({
        serverId: serverIpAddresses.serverId,
        kind: serverIpAddresses.kind,
        createdAt: serverIpAddresses.createdAt,
      })
      .from(serverIpAddresses)
      .where(
        and(
          eq(serverIpAddresses.address, q.ip),
          ne(serverIpAddresses.kind, "left_out"),
        ),
      ),
    getDb()
      .select()
      .from(ipAssignments)
      .where(
        and(
          eq(ipAssignments.address, q.ip),
          lte(ipAssignments.assignedAt, new Date(q.to).toISOString()),
          or(
            isNull(ipAssignments.releasedAt),
            gte(ipAssignments.releasedAt, new Date(q.from).toISOString()),
          ),
        ),
      ),
    listAllServers(),
    subnetsOn(),
  ]);
  const pool = [
    ...rows,
    ...subnets
      .filter((s) => isInside(s, q.ip))
      .map(({ serverId, use, createdAt }) => ({
        serverId,
        kind: use === "shared" ? "shared" : "dedicated",
        createdAt,
      })),
  ];
  const ids = [...new Set([...pool, ...held].map((r) => r.serverId))];
  const { read, unsure } = await readServers(
    ids.map((serverId) => ({
      serverId,
      serverName: servers.find((s) => s.id === serverId)?.name ?? null,
    })),
    servers.filter((s) => s.agent?.certFingerprint && !ids.includes(s.id)),
    q,
    opts.ms ?? SEARCH_MS,
  );

  const sharedOn = new Set(
    pool.filter((p) => p.kind === "shared").map((p) => p.serverId),
  );
  const tagged = [
    ...(await tagConnections(read, held, q.ip, sharedOn)),
    ...(await tagVisits(read)),
  ].sort((a, b) => Math.abs(a.ms - q.at) - Math.abs(b.ms - q.at));
  const groups = new Map<string, { hold: Hold | null; match: Found }>();
  for (const { owner, hold, row } of tagged
    .slice(0, MAX_ROWS)
    .sort((a, b) => a.ms - b.ms)) {
    const key = JSON.stringify([owner, hold?.id]);
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { hold, match: found(owner, hold) }));
    group.match.rows.push(row);
  }
  const list = [...groups.values()];
  if (q.readsConnections)
    for (const h of held)
      if (!list.some((g) => g.hold?.id === h.id))
        list.push({
          hold: h,
          match: found(
            {
              teamId: h.teamId,
              nowTeamId: null,
              appId: h.appId,
              name: h.appName,
              ownerToday: false,
              address: "own",
            },
            h,
          ),
        });
  const atTime = (g: { hold: Hold | null }) =>
    g.hold && holdCovers(g.hold, q.at) ? 1 : 0;
  list.sort(
    (a, b) =>
      atTime(b) - atTime(a) || b.match.rows.length - a.match.rows.length,
  );

  const those = (keep: (r: ServerRead) => boolean): NamedServer[] =>
    read
      .filter(keep)
      .map(({ serverId, serverName }) => ({ serverId, serverName }));
  return {
    matches: await nameTeams(
      list.map((g) => g.match),
      held,
    ),
    searched: read.length,
    unreachable: read.length
      ? read.flatMap(({ serverId, serverName, reason }) =>
          reason ? [{ serverId, serverName, reason }] : [],
        )
      : unsure,
    incomplete: those((r) => r.gap),
    lost: those((r) => r.lost),
    trimmed: those((r) => r.trimmed),
    unseen: those((r) => r.unseen),
    addedLater: those(
      ({ serverId }) =>
        !held.some((h) => h.serverId === serverId) &&
        pool.some(
          (p) => p.serverId === serverId && Date.parse(p.createdAt) > q.to,
        ),
    ),
    unread: those((r) => r.unread),
    truncated: tagged.length > MAX_ROWS || read.some((r) => r.truncated),
  };
}

const minute = (ms: number) =>
  `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;

interface CleanSearch {
  ip: string;
  at: number;
  from: number;
  to: number;
  port: number;
  destination: string;
  host: string;
  visitor: string;
  readsVisits: boolean;
  readsConnections: boolean;
}

/** An address as the logs write it: an IPv4 one inside an IPv6 one is the IPv4 one. */
function cleanAddress(raw: string | null | undefined): string {
  if (!raw?.trim()) return "";
  const address = cleanPoolAddress(raw);
  return address.startsWith("::ffff:")
    ? cleanPoolAddress(clientKeyAddress(address))
    : address;
}

function clean(input: NetworkLogSearch): CleanSearch {
  const ip = cleanAddress(input.ip) || cleanPoolAddress(input.ip);
  const visitor = cleanAddress(input.visitor);
  const destination = cleanAddress(input.destination);
  const host = input.host?.trim()
    ? (parseHostAddress(input.host)?.host ?? null)
    : "";
  if (host === null)
    throw userError("servers.networkLogs.host", { host: input.host!.trim() });
  const at = Date.parse(input.at);
  if (!Number.isFinite(at)) throw userError("servers.networkLogs.time");
  const { windowMinutes } = input;
  if (
    !Number.isInteger(windowMinutes) ||
    windowMinutes < 1 ||
    windowMinutes > MAX_WINDOW_MINUTES
  )
    throw userError("servers.networkLogs.window");
  const port = input.port ?? 0;
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw userError("servers.networkLogs.port");
  const span = windowMinutes * 60_000;
  const readsVisits = Boolean(host || visitor);
  return {
    ip,
    visitor,
    destination,
    host,
    port,
    at,
    from: at - span,
    to: at + span,
    readsVisits,
    readsConnections: Boolean(port || destination) || !readsVisits,
  };
}

interface ServerRead extends NamedServer {
  connections: ConnectionRow[];
  visits: AccessRow[];
  pages: number;
  gap: boolean;
  lost: boolean;
  trimmed: boolean;
  unseen: boolean;
  unread: boolean;
  truncated: boolean;
  reason: NotReadReason | null;
}
type Clock = { over: boolean };

/** Whether a server outside the pool has the address on it now; null when it cannot say. */
async function hasAddress(server: Server, ip: string): Promise<boolean | null> {
  const among = ({ v4, v6 }: ServerAddresses) =>
    [...v4, ...v6].some((a) => canonicalHost(a) === ip);
  if (among(await serverAddresses(server, { askAgent: false }))) return true;
  if (serverAnswers(server.id) === false) return null;
  const live = await serverAddresses(server);
  return among(live) || (live.v6Known ? false : null);
}

/**
 * Every server at once, one search at a time on each, and all of it within `ms`. The `others` are read
 * only if they have the address now, and one slow to say it is not waited for.
 */
async function readServers(
  servers: { serverId: string; serverName: string | null }[],
  others: Server[],
  q: CleanSearch,
  ms: number,
): Promise<{ read: ServerRead[]; unsure: NetworkLogResult["unreachable"] }> {
  const clock: Clock = { over: false };
  const timers: NodeJS.Timeout[] = [];
  const after = (wait: number) =>
    new Promise<void>((resolve) => timers.push(setTimeout(resolve, wait)));
  const timeUp = after(ms).then(() => {
    clock.over = true;
  });
  const lookedUp = after(Math.min(ms, HEALTH_HELLO_TIMEOUT_MS)).then(
    () => null,
  );
  const unsure: NetworkLogResult["unreachable"] = [];

  async function readOne(
    serverId: string,
    serverName: string | null,
  ): Promise<ServerRead> {
    const out: ServerRead = {
      serverId,
      serverName: serverName ?? serverId,
      connections: [],
      visits: [],
      pages: 0,
      gap: false,
      lost: false,
      trimmed: false,
      unseen: false,
      unread: false,
      truncated: false,
      reason: serverName ? null : "removed",
    };
    if (!serverName) return out;
    let done = false;
    await Promise.race([
      withKeyedLock(`network-logs:${serverId}`, () =>
        readServer(out, q, clock),
      ).then(() => (done = !clock.over)),
      timeUp,
    ]);
    if (!done) out[out.pages || out.reason ? "truncated" : "unread"] = true;
    return out;
  }

  try {
    const read = await Promise.all([
      ...servers.map((s) => readOne(s.serverId, s.serverName)),
      ...others.map(async (s) => {
        const has = await Promise.race([
          hasAddress(s, q.ip).catch(() => null),
          lookedUp,
        ]);
        if (has) return readOne(s.id, s.name);
        if (has === null)
          unsure.push({
            serverId: s.id,
            serverName: s.name,
            reason: "offline",
          });
        return null;
      }),
    ]);
    return { read: read.filter((r) => r !== null), unsure };
  } finally {
    timers.forEach(clearTimeout);
  }
}

/** Fills `out`, and leaves it alone once the clock is over: the search has answered with it by then. */
async function readServer(
  out: ServerRead,
  q: CleanSearch,
  clock: Clock,
): Promise<void> {
  if (clock.over) return;
  try {
    const conn = await readAgent(out.serverId);
    try {
      const { capabilities, publicAddresses } = await conn.hello();
      if (clock.over) return;
      if (q.readsConnections) {
        if (capabilities.includes(EGRESS_LOG_CAPABILITY)) {
          await readLog(
            out,
            out.connections,
            { matchIp: q.ip, matchHost: "", matchPort: q.port },
            q,
            clock,
            (req) => conn.readConnectionLog(req),
            (r) =>
              !q.destination ||
              canonicalHost(r.destinationIp) === q.destination,
          );
          if (clock.over) return;
          out.unseen =
            out.connections.length === 0 &&
            capabilities.includes(HOST_ADDRESSES_CAPABILITY) &&
            !publicAddresses.some((a) => canonicalHost(a) === q.ip);
        } else out.reason = "outdated";
      }
      if (q.readsVisits) {
        if (capabilities.includes(ACCESS_LOG_CAPABILITY))
          await readLog(
            out,
            out.visits,
            { matchIp: q.visitor, matchHost: q.host, matchPort: 0 },
            q,
            clock,
            (req) => conn.readAccessLog(req),
          );
        else out.reason = "outdated";
      }
    } finally {
      conn.close();
    }
  } catch (e) {
    if (clock.over) return;
    console.warn(`[deplo] network logs of ${out.serverId}:`, e);
    out.reason =
      e instanceof AgentOutdatedError || e instanceof AgentNeedsReinstallError
        ? "outdated"
        : out.pages > 0
          ? "stopped"
          : "offline";
  }
}

/** Keeps the MAX_ROWS rows nearest to the time asked: the minute before it and all after, then the rest before. */
async function readLog<R extends { unixMs: number }>(
  out: ServerRead,
  rows: R[],
  match: Pick<ReadServerLogRequest, "matchIp" | "matchHost" | "matchPort">,
  q: CleanSearch,
  clock: Clock,
  read: (req: ReadServerLogRequest) => Promise<{
    rows: R[];
    nextCursor: string;
    gap: boolean;
    lost: number;
    trimmed: boolean;
    windowEnd: boolean;
  }>,
  keep: (row: R) => boolean = () => true,
): Promise<void> {
  const far = (r: R) => Math.abs(r.unixMs - q.at);
  // How far the rows kept reach once some were left out: nothing farther can matter.
  let reach = Infinity;
  const middle = Math.max(q.from, q.at - NEAR_MS);
  for (const [sinceUnixMs, untilUnixMs] of [
    [middle, q.to],
    [q.from, middle - 1],
  ] as const) {
    if (sinceUnixMs > untilUnixMs || q.at - untilUnixMs > reach) continue;
    let cursor = "";
    for (;;) {
      if (out.pages >= MAX_PAGES) {
        out.truncated = true;
        return;
      }
      const page = await read({
        ...match,
        sinceUnixMs,
        untilUnixMs,
        cursor,
        limit: PAGE_ROWS,
      });
      if (clock.over) return;
      out.pages++;
      out.gap ||= page.gap;
      out.lost ||= page.lost > 0;
      out.trimmed ||= Boolean(page.trimmed);
      for (const r of page.rows) if (keep(r)) rows.push(r);
      if (rows.length > MAX_ROWS) {
        rows.sort((a, b) => far(a) - far(b));
        rows.length = MAX_ROWS;
        reach = far(rows[MAX_ROWS - 1]!);
        out.truncated = true;
      }
      const last = page.rows.at(-1);
      if (page.windowEnd || (last && last.unixMs - q.at > reach)) break;
      cursor = page.nextCursor;
    }
  }
}

type Found = NetworkLogMatch;

const found = (owner: Owner, hold: Hold | null): Found => ({
  ...owner,
  teamName: hold?.teamName ?? null,
  teamSlug: null,
  nowTeamName: null,
  since: hold?.assignedAt ?? null,
  until: hold?.releasedAt ?? null,
  rows: [],
});

/** Today's name and slug, else the name kept with the address. */
async function nameTeams(
  matches: NetworkLogMatch[],
  held: Hold[],
): Promise<NetworkLogMatch[]> {
  const ids = [
    ...new Set(
      matches.flatMap((m) => [m.teamId ?? [], m.nowTeamId ?? []].flat()),
    ),
  ];
  const rows = await getDb()
    .select({ id: teamsTable.id, name: teamsTable.name, slug: teamsTable.slug })
    .from(teamsTable)
    .where(inArray(teamsTable.id, ids));
  const teams = new Map(rows.map((t) => [t.id, t]));
  return matches.map((m) => {
    const team = teams.get(m.teamId ?? "");
    return {
      ...m,
      teamName:
        team?.name ??
        m.teamName ??
        held.find((h) => h.teamId === m.teamId)?.teamName ??
        null,
      teamSlug: team?.slug ?? null,
      nowTeamName: teams.get(m.nowTeamId ?? "")?.name ?? null,
    };
  });
}
