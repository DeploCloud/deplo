import "server-only";

import { isDeepStrictEqual } from "node:util";
import { and, asc, eq, isNotNull, isNull, or } from "drizzle-orm";
import { parse } from "yaml";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import {
  hasSuspendedPage,
  withSuspendedPage,
  type SuspendedHost,
} from "../../deploy/suspended-page-stack";
import { panelRouteFile } from "../../deploy/traefik-stack";
import { isServedDomain } from "../../deploy/cloudflare";
import {
  applyTraefikConfig,
  fetchHostInfo,
  withTraefikStackLock,
} from "../../infra/agent-client/host-ops";
import { AgentHostOpsUnsupportedError } from "../../infra/agent-client/errors";
import { onAgentLink, serverAnswers } from "../../infra/agent-link/registry";
import { offlinePageHtml } from "../../notify/offline-page";
import { instanceLocale, notifyText } from "../../notify/text";
import type {
  CertProvider,
  DomainEntrypoint,
  DomainStatus,
} from "../../types/domain";
import { messageOf } from "../../utils";
import { instanceFrozen } from "../deplo-move/freeze";
import { getServerById, listAllServers } from "../servers/roster";

// Read from the teams and domains as they are now, never kept: a removed domain or a lifted suspension leaves no router behind.
async function suspendedHosts(
  serverId?: string,
): Promise<(SuspendedHost & { serverId: string })[]> {
  const rows = await getDb()
    .select({
      serverId: appsTable.serverId,
      name: domainsTable.name,
      certProvider: domainsTable.certProvider,
      entrypoint: domainsTable.entrypoint,
      tunnel: domainsTable.tunnel,
      status: domainsTable.status,
      proxied: domainsTable.proxied,
      ssl: domainsTable.ssl,
    })
    .from(domainsTable)
    .innerJoin(appsTable, eq(appsTable.id, domainsTable.appId))
    .innerJoin(teamsTable, eq(teamsTable.id, appsTable.teamId))
    .where(
      and(
        or(isNotNull(teamsTable.suspendedAt), isNotNull(appsTable.suspendedAt)),
        isNull(appsTable.deletingAt),
        serverId ? eq(appsTable.serverId, serverId) : undefined,
      ),
    )
    .orderBy(asc(appsTable.serverId), asc(domainsTable.name));
  // Only what the App's own router serves: a pending domain would have the proxy ordering a certificate it cannot get.
  return rows
    .filter((r) => isServedDomain({ ...r, status: r.status as DomainStatus }))
    .map((r) => ({
      serverId: r.serverId,
      name: r.name,
      certProvider: (r.certProvider ?? undefined) as CertProvider | undefined,
      entrypoint: (r.entrypoint ?? undefined) as DomainEntrypoint | undefined,
      tunnel: r.tunnel ?? undefined,
    }));
}

async function pageHtml(): Promise<string> {
  const locale = await instanceLocale();
  return offlinePageHtml(
    notifyText(locale, "offlinePage.unavailable"),
    null,
    locale,
  );
}

export type SuspendedPageOutcome = "applied" | "unchanged" | "skipped";

// The proxy was read and still owes a change: a retry is due whatever else is known.
class ChangeRefused extends Error {}

/** Puts on the server's proxy the neutral page for exactly the suspended teams' and Apps' domains it serves, or takes it off. */
export async function syncSuspendedPage(
  serverId: string,
): Promise<SuspendedPageOutcome> {
  if (await instanceFrozen()) return "skipped";
  const server = await getServerById(serverId);
  if (!server || server.importOnly) return "skipped";
  return withTraefikStackLock(serverId, async () => {
    // Empty: Deplo did not install this server's proxy.
    const yaml = (await fetchHostInfo(serverId)).traefikComposeYaml;
    if (!yaml) return "skipped";
    // The panel's catch-all already answers there, from app/api/offline.
    const hosts =
      panelRouteFile(yaml) === null ? await suspendedHosts(serverId) : [];
    if (hosts.length === 0 && !hasSuspendedPage(yaml)) return "unchanged";
    const next = withSuspendedPage(yaml, hosts, await pageHtml());
    if (isDeepStrictEqual(parse(next), parse(yaml))) return "unchanged";
    const res = await applyTraefikConfig(serverId, { composeYaml: next });
    if (!res.ok)
      throw new ChangeRefused(
        res.error || `The proxy on ${server.name} did not take the change`,
      );
    return "applied";
  });
}

/** Every server once; one that does not answer, or fails, is retried until it takes the change. */
export async function syncSuspendedPagesEverywhere(): Promise<void> {
  if (await instanceFrozen()) return;
  for (const s of await listAllServers()) {
    if (s.importOnly) continue;
    if (serverAnswers(s.id) === false) retryLater(s.id);
    else await syncOrRetry(s.id, true);
  }
}

type Retry = { delay: number; timer: ReturnType<typeof setTimeout> | null };
const SYNC = Symbol.for("deplo.suspended-page.sync");
type SyncState = {
  running: Promise<void> | null;
  again: boolean;
  seen: string | null;
  off: (() => void) | null;
  retries: Map<string, Retry>;
  unsupported: Set<string>;
};
const g = globalThis as unknown as { [SYNC]?: SyncState };
const state = (): SyncState =>
  (g[SYNC] ??= {
    running: null,
    again: false,
    seen: null,
    off: null,
    retries: new Map(),
    unsupported: new Set(),
  });

const RETRY_MS = 30_000;
const RETRY_MAX_MS = 10 * 60_000;

function forget(serverId: string): void {
  const r = state().retries.get(serverId);
  if (r?.timer) clearTimeout(r.timer);
  state().retries.delete(serverId);
}

/**
 * `mayOwe`: the server may carry a page that must change, as after a suspension or a reactivation. A link-up
 * owes nothing unless its server has suspended domains, a retry already pending, or a proxy that refused.
 */
async function syncOrRetry(serverId: string, mayOwe: boolean): Promise<void> {
  const s = state();
  try {
    await syncSuspendedPage(serverId);
    forget(serverId);
  } catch (e) {
    // An agent without host operations never takes the page: said once, tried again at its next link-up.
    if (e instanceof AgentHostOpsUnsupportedError) {
      forget(serverId);
      if (s.unsupported.has(serverId)) return;
      s.unsupported.add(serverId);
      console.warn(`[suspended-page] ${serverId}: ${messageOf(e)}`);
      return;
    }
    const owes =
      mayOwe ||
      s.retries.has(serverId) ||
      e instanceof ChangeRefused ||
      (await suspendedHosts(serverId).catch(() => [])).length > 0;
    if (!owes) return;
    console.warn(`[suspended-page] ${serverId}: ${messageOf(e)}`);
    retryLater(serverId);
  }
}

// 30 s doubling to 10 min: a server that stays away costs a few connects an hour, and its link-up starts over.
function retryLater(serverId: string): void {
  const s = state();
  const r = s.retries.get(serverId) ?? { delay: 0, timer: null };
  s.retries.set(serverId, r);
  if (r.timer) return;
  r.delay = r.delay ? Math.min(r.delay * 2, RETRY_MAX_MS) : RETRY_MS;
  r.timer = setTimeout(() => {
    r.timer = null;
    void syncOrRetry(serverId, true);
  }, r.delay);
  r.timer.unref?.();
}

/** Every scheduled retry, now rather than at its time; the backoff carries on from where it was. */
export async function retryPendingSuspendedPages(): Promise<void> {
  const due = [...state().retries].filter(([, r]) => r.timer);
  for (const [, r] of due) {
    clearTimeout(r.timer!);
    r.timer = null;
  }
  await Promise.all(due.map(([id]) => syncOrRetry(id, true)));
}

/** A server's link came up: its backoff starts over, and a server that owes nothing gets no retry. */
export async function syncAfterLinkUp(serverId: string): Promise<void> {
  const r = state().retries.get(serverId);
  if (r) {
    if (r.timer) clearTimeout(r.timer);
    r.timer = null;
    r.delay = 0;
  }
  await syncOrRetry(serverId, false);
}

export function __suspendedPageRetriesForTest(): Record<string, number> {
  return Object.fromEntries(
    [...state().retries]
      .filter(([, r]) => r.timer)
      .map(([id, r]) => [id, r.delay]),
  );
}

export function __resetSuspendedPageForTest(): void {
  for (const id of [...state().retries.keys()]) forget(id);
  state().unsupported.clear();
}

const REACTIVATION_WAIT_MS = 20_000;

/** A team or one App just reactivated: its servers drop the page before its Apps start, waited for up to `ms`; one that fails is retried. */
export async function clearSuspendedPageFor(
  teamId: string,
  ms = REACTIVATION_WAIT_MS,
  appId?: string,
): Promise<void> {
  const servers = await getDb()
    .selectDistinct({ id: appsTable.serverId })
    .from(appsTable)
    .where(appId ? eq(appsTable.id, appId) : eq(appsTable.teamId, teamId));
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.all(servers.map((r) => syncOrRetry(r.id, true))),
    new Promise<void>((done) => {
      timer = setTimeout(done, ms);
      timer.unref?.();
    }),
  ]);
  clearTimeout(timer);
}

/** After a team or App is suspended or purged: runs in the background, coalescing calls made while one runs. */
export function syncSuspendedPagesSoon(): Promise<void> {
  const s = state();
  if (s.running) {
    s.again = true;
    return s.running;
  }
  s.running = (async () => {
    do {
      s.again = false;
      await syncSuspendedPagesEverywhere().catch((e) =>
        console.warn(`[suspended-page] sync failed: ${messageOf(e)}`),
      );
    } while (s.again);
  })().finally(() => {
    s.running = null;
  });
  return s.running;
}

const WATCH_MS = 60_000;

async function fingerprint(): Promise<string> {
  const [hosts, locale] = await Promise.all([
    suspendedHosts(),
    instanceLocale(),
  ]);
  return JSON.stringify([locale, hosts]);
}

/** Each server gets its page when it links; a domain changed while its team is suspended is followed within a minute. */
export function startSuspendedPageSync(): void {
  const s = state();
  if (s.off) return;
  const watch = () =>
    fingerprint()
      .then((now) => {
        const changed = s.seen !== null && s.seen !== now;
        s.seen = now;
        if (changed) void syncSuspendedPagesSoon();
      })
      .catch((e) => console.warn(`[suspended-page] ${messageOf(e)}`));
  void watch();
  const timer = setInterval(() => void watch(), WATCH_MS);
  timer.unref?.();
  const unlink = onAgentLink((e) => {
    if (e.type !== "up") return;
    void syncAfterLinkUp(e.serverId);
  });
  s.off = () => {
    clearInterval(timer);
    unlink();
  };
}
