import "server-only";

import { and, eq, gte, inArray, isNull, lte, or } from "drizzle-orm";

import type {
  AccessRow,
  ConnectionRow,
  ReadServerLogRequest,
} from "../../agent/gen/server_logs";
import { actorName } from "../../auth/current-user";
import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { appPreviews } from "../../db/schema/control-plane/deployments";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import {
  ipAssignments,
  serverIpAddresses,
} from "../../db/schema/control-plane/network";
import { environments, projects } from "../../db/schema/control-plane/projects";
import { parseHostAddress } from "../../host-address";
import { activityText } from "../../i18n/activity-text";
import { userError } from "../../i18n/user-error";
import { readAgent } from "../../infra/agent-client/connect";
import {
  AgentNeedsReinstallError,
  AgentOutdatedError,
} from "../../infra/agent-client/errors";
import {
  ACCESS_LOG_CAPABILITY,
  EGRESS_LOG_CAPABILITY,
} from "../../infra/agent-client/hello-capabilities";
import { requireActiveTeamId, requireInstanceAdmin } from "../../membership";
import { recordActivity } from "../activity";
import { isHostingProfile } from "../hosting/profile";
import { cleanPoolAddress } from "../ip-pool/pool";
import { listAllServers } from "../servers/roster";

export const MAX_ROWS = 1000;
// A page stops after 200,000 rows read, so this covers a log at its 1 GB ceiling.
export const MAX_PAGES = 50;
const MAX_WINDOW_MINUTES = 24 * 60;

export interface NetworkLogSearch {
  /** An address of one of the servers, never a visitor's. */
  ip: string;
  at: string;
  /** Minutes before and after `at`. */
  windowMinutes: number;
  /** The port connected to. */
  port?: number | null;
  /** With a host or a visitor the visits are read; connections are read without them, or with a port. */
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
  visitorIp?: string;
  method?: string;
  host?: string;
  path?: string;
  status?: number;
  bytes?: number;
  durationMs?: number;
}

export interface NetworkLogMatch {
  teamId: string | null;
  teamName: string | null;
  appId: string | null;
  /** The App's or the database's name. */
  name: string | null;
  /** Since when the team held the address; null when it was not the team's own. */
  since: string | null;
  rows: NetworkLogRow[];
}

export type NotReadReason = "offline" | "outdated" | "removed";

interface NamedServer {
  serverId: string;
  serverName: string;
}

export interface NetworkLogResult {
  matches: NetworkLogMatch[];
  /** How many servers held the address in the window. */
  searched: number;
  unreachable: (NamedServer & { reason: NotReadReason })[];
  /** Their logs do not go back to the start of the window. */
  incomplete: NamedServer[];
  /** There is more than was read. */
  truncated: boolean;
}

interface Owner {
  teamId: string | null;
  appId: string | null;
  name: string | null;
}
type Tagged = { ms: number; owner: Owner; row: NetworkLogRow };

export async function searchNetworkLogs(
  input: NetworkLogSearch,
): Promise<NetworkLogResult> {
  await requireInstanceAdmin();
  const teamId = await requireActiveTeamId();
  return runNetworkLogSearch(input, { actor: await actorName(), teamId });
}

/** Ungated, for the hosting engine too: the caller holds its own gate. */
export async function runNetworkLogSearch(
  input: NetworkLogSearch,
  opts: { actor: string; teamId?: string },
): Promise<NetworkLogResult> {
  if (!(await isHostingProfile()))
    throw userError("servers.networkLogs.hostingOnly");
  const q = clean(input);
  await recordActivity(
    "instance",
    activityText("instance.networkLogSearch", {
      what: [q.ip, q.port, q.host, q.visitor].filter(Boolean).join(" · "),
      from: minute(q.from),
      to: minute(q.to),
    }),
    opts.actor,
    null,
    opts.teamId ?? null,
  );

  const [pool, held, servers] = await Promise.all([
    getDb()
      .select({ serverId: serverIpAddresses.serverId })
      .from(serverIpAddresses)
      .where(eq(serverIpAddresses.address, q.ip)),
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
  ]);
  const ids = [...new Set([...pool, ...held].map((r) => r.serverId))];
  const read = await Promise.all(
    ids.map((serverId) => {
      const server = servers.find((s) => s.id === serverId);
      return readServer(serverId, server?.name ?? null, q);
    }),
  );

  const [connections, visits] = await Promise.all([
    tagConnections(read),
    tagVisits(read),
  ]);
  const found = [...connections, ...visits].sort((a, b) => a.ms - b.ms);
  const matches = new Map<string, NetworkLogMatch>();
  for (const { owner, row } of found.slice(0, MAX_ROWS)) {
    const key = JSON.stringify([owner.teamId, owner.appId, owner.name]);
    let match = matches.get(key);
    if (!match) {
      const own = held.find(
        (h) =>
          h.teamId === owner.teamId && (!h.appId || h.appId === owner.appId),
      );
      match = {
        ...owner,
        teamName: null,
        since: own?.assignedAt ?? null,
        rows: [],
      };
      matches.set(key, match);
    }
    match.rows.push(row);
  }
  const list = [...matches.values()];
  for (const h of held)
    if (!list.some((m) => m.teamId === h.teamId && m.since))
      list.push({
        teamId: h.teamId,
        teamName: h.teamName,
        appId: h.appId,
        name: h.appName,
        since: h.assignedAt,
        rows: [],
      });
  await nameTeams(list);

  const named = (r: ServerRead): NamedServer => ({
    serverId: r.serverId,
    serverName: r.serverName,
  });
  return {
    matches: list.sort((a, b) => b.rows.length - a.rows.length),
    searched: ids.length,
    unreachable: read.flatMap((r) =>
      r.reason ? [{ ...named(r), reason: r.reason }] : [],
    ),
    incomplete: read.filter((r) => r.gap).map(named),
    truncated: found.length > MAX_ROWS || read.some((r) => r.truncated),
  };
}

const minute = (ms: number) =>
  `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;

interface CleanSearch {
  ip: string;
  from: number;
  to: number;
  port: number;
  host: string;
  visitor: string;
}

function clean(input: NetworkLogSearch): CleanSearch {
  const ip = cleanPoolAddress(input.ip);
  const visitor = input.visitor?.trim() ? cleanPoolAddress(input.visitor) : "";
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
  return { ip, visitor, host, port, from: at - span, to: at + span };
}

interface ServerRead extends NamedServer {
  connections: ConnectionRow[];
  visits: AccessRow[];
  gap: boolean;
  truncated: boolean;
  reason: NotReadReason | null;
}

async function readServer(
  serverId: string,
  serverName: string | null,
  q: CleanSearch,
): Promise<ServerRead> {
  const out: ServerRead = {
    serverId,
    serverName: serverName ?? serverId,
    connections: [],
    visits: [],
    gap: false,
    truncated: false,
    reason: serverName ? null : "removed",
  };
  if (!serverName) return out;
  const readVisits = Boolean(q.host || q.visitor);
  const window = { sinceUnixMs: q.from, untilUnixMs: q.to };
  try {
    const conn = await readAgent(serverId);
    try {
      const { capabilities } = await conn.hello();
      if (q.port || !readVisits) {
        if (capabilities.includes(EGRESS_LOG_CAPABILITY))
          await readWindow(
            out,
            out.connections,
            { ...window, matchIp: q.ip, matchHost: "", matchPort: q.port },
            (req) => conn.readConnectionLog(req),
          );
        else out.reason = "outdated";
      }
      if (readVisits) {
        if (capabilities.includes(ACCESS_LOG_CAPABILITY))
          await readWindow(
            out,
            out.visits,
            { ...window, matchIp: q.visitor, matchHost: q.host, matchPort: 0 },
            (req) => conn.readAccessLog(req),
          );
        else out.reason = "outdated";
      }
    } finally {
      conn.close();
    }
  } catch (e) {
    console.warn(`[deplo] network logs of ${serverId}:`, e);
    out.reason =
      e instanceof AgentOutdatedError || e instanceof AgentNeedsReinstallError
        ? "outdated"
        : "offline";
  }
  return out;
}

async function readWindow<R>(
  out: ServerRead,
  rows: R[],
  filter: Omit<ReadServerLogRequest, "cursor" | "limit">,
  read: (req: ReadServerLogRequest) => Promise<{
    rows: R[];
    nextCursor: string;
    gap: boolean;
    windowEnd: boolean;
  }>,
): Promise<void> {
  let cursor = "";
  for (let i = 0; i < MAX_PAGES; i++) {
    // One more than is kept, to tell a log cut at the cap from one that ends there.
    const limit = MAX_ROWS + 1 - rows.length;
    const page = await read({ ...filter, cursor, limit });
    rows.push(...page.rows);
    out.gap ||= page.gap;
    if (rows.length > MAX_ROWS) break;
    if (page.windowEnd) return;
    cursor = page.nextCursor;
  }
  out.truncated = true;
}

const iso = (ms: number) => new Date(ms).toISOString();
const NOBODY: Owner = { teamId: null, appId: null, name: null };

/** By the App, preview or database of its container; one deleted since still has its network's team. */
async function tagConnections(read: ServerRead[]): Promise<Tagged[]> {
  const all = read.flatMap((r) => r.connections);
  if (!all.length) return [];
  const db = getDb();
  const ids = [...new Set(all.map((r) => r.appId).filter(Boolean))];
  const envIds = [...new Set(all.map((r) => after(r.network, "deplo-env-")))];
  const app = {
    appId: appsTable.id,
    teamId: appsTable.teamId,
    name: appsTable.name,
  };
  const [apps, previews, databases, envs] = await Promise.all([
    db
      .select({ id: appsTable.id, ...app })
      .from(appsTable)
      .where(inArray(appsTable.id, ids)),
    db
      .select({ id: appPreviews.id, ...app })
      .from(appPreviews)
      .innerJoin(appsTable, eq(appsTable.id, appPreviews.appId))
      .where(inArray(appPreviews.id, ids)),
    db
      .select({
        id: databasesTable.id,
        teamId: databasesTable.teamId,
        name: databasesTable.name,
      })
      .from(databasesTable)
      .where(inArray(databasesTable.id, ids)),
    db
      .select({ id: environments.id, teamId: projects.teamId })
      .from(environments)
      .innerJoin(projects, eq(projects.id, environments.projectId))
      .where(inArray(environments.id, envIds)),
  ]);
  const owners = new Map<string, Owner>();
  for (const { id, ...owner } of [
    ...databases.map((d) => ({ ...d, appId: null })),
    ...previews,
    ...apps,
  ])
    owners.set(id, owner);
  const teamOfEnv = new Map(envs.map((e) => [e.id, e.teamId]));
  return read.flatMap(({ serverName, connections }) =>
    connections.map((r) => ({
      ms: r.unixMs,
      owner: owners.get(r.appId) ?? {
        teamId:
          after(r.network, "deplo-team-") ||
          teamOfEnv.get(after(r.network, "deplo-env-")) ||
          null,
        appId: null,
        name: r.slug || null,
      },
      row: {
        at: iso(r.unixMs),
        serverName,
        protocol: r.protocol,
        sourceIp: r.sourceIp,
        sourcePort: r.sourcePort,
        egressIp: r.egressIp,
        destinationIp: r.destinationIp,
        destinationPort: r.destinationPort,
      },
    })),
  );
}

const after = (s: string, prefix: string) =>
  s.startsWith(prefix) ? s.slice(prefix.length) : "";

/** By the domain that answered: one name can serve several Apps of a team, each on its own path. */
async function tagVisits(read: ServerRead[]): Promise<Tagged[]> {
  const all = read.flatMap((r) => r.visits);
  if (!all.length) return [];
  const db = getDb();
  const hosts = [...new Set(all.map((r) => r.host.toLowerCase()))];
  const app = {
    appId: appsTable.id,
    teamId: appsTable.teamId,
    name: appsTable.name,
  };
  const [domains, previews] = await Promise.all([
    db
      .select({
        host: domainsTable.name,
        prefix: domainsTable.pathPrefix,
        ...app,
      })
      .from(domainsTable)
      .innerJoin(appsTable, eq(appsTable.id, domainsTable.appId))
      .where(inArray(domainsTable.name, hosts)),
    db
      .select({ host: appPreviews.host, ...app })
      .from(appPreviews)
      .innerJoin(appsTable, eq(appsTable.id, appPreviews.appId))
      .where(inArray(appPreviews.host, hosts)),
  ]);
  const routes = [
    ...domains.map((d) => ({
      ...d,
      prefix: d.prefix?.replace(/\/$/, "") ?? "",
    })),
    ...previews.map((p) => ({ ...p, prefix: "" })),
  ].sort((a, b) => b.prefix.length - a.prefix.length);
  const ownerOf = (r: AccessRow): Owner => {
    const host = r.host.toLowerCase();
    const route = routes.find(
      (d) => d.host === host && `${r.path}/`.startsWith(`${d.prefix}/`),
    );
    if (!route) return NOBODY;
    const { teamId, appId, name } = route;
    return { teamId, appId, name };
  };
  return read.flatMap(({ serverName, visits }) =>
    visits.map((r) => ({
      ms: r.unixMs,
      owner: ownerOf(r),
      row: {
        at: iso(r.unixMs),
        serverName,
        visitorIp: r.clientIp,
        method: r.method,
        host: r.host,
        path: r.path,
        status: r.status,
        bytes: r.bytes,
        durationMs: r.durationMs,
      },
    })),
  );
}

async function nameTeams(matches: NetworkLogMatch[]): Promise<void> {
  const ids = [...new Set(matches.flatMap((m) => m.teamId ?? []))];
  const rows = await getDb()
    .select({ id: teamsTable.id, name: teamsTable.name })
    .from(teamsTable)
    .where(inArray(teamsTable.id, ids));
  for (const m of matches)
    m.teamName = rows.find((r) => r.id === m.teamId)?.name ?? m.teamName;
}
