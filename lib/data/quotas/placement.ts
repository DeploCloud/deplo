import "server-only";

import { and, eq, inArray, isNull } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import { ipAssignments } from "../../db/schema/control-plane/network";
import { teamQuotas } from "../../db/schema/control-plane/quotas";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import { translateError, userError } from "../../i18n/user-error";
import { isInstanceAdmin } from "../../membership";
import { isHostingProfile } from "../hosting/profile";
import {
  assertNotRefused,
  refusalError,
  refusedServerIds,
  type ServerRefusal,
} from "../hosting/userns";
import { quotaCpuOvercommit, readTeamQuota, type TeamQuota } from "./quota";

interface Room {
  cpuMillis: number;
  memoryMb: number;
  diskGb: number;
}

type Shortfall = "noSpecs" | "memory" | "disk" | "cpu";

// Zeros are a server that never reported: unknown, not empty.
// shortcut: a flat reserve for the system and Deplo; per-server reserves the day one is asked for.
function sellable(
  s: { cpuCores: number; memoryMb: number; diskGb: number },
  ratio: number,
): Room | null {
  if (!(s.cpuCores > 0 && s.memoryMb > 0 && s.diskGb > 0)) return null;
  return {
    cpuMillis: Math.floor(s.cpuCores * 1000 * ratio),
    memoryMb: Math.max(
      0,
      Math.floor(s.memoryMb - Math.max(512, s.memoryMb * 0.1)),
    ),
    diskGb: Math.floor(s.diskGb * 0.9),
  };
}

// An address given to one App alone places nothing new.
const heldByTeam = and(
  isNull(ipAssignments.releasedAt),
  isNull(ipAssignments.appId),
);

/** Where each quota team runs, or holds an IP to run on: a team holds its whole quota on every server it uses. */
async function quotaPlacements(): Promise<
  { serverId: string; quota: typeof teamQuotas.$inferSelect }[]
> {
  const db = getDb();
  const quotas = await db.select().from(teamQuotas);
  if (!quotas.length) return [];
  const ids = quotas.map((q) => q.teamId);
  const [apps, dbs, ips] = await Promise.all([
    db
      .selectDistinct({
        teamId: appsTable.teamId,
        serverId: appsTable.serverId,
      })
      .from(appsTable)
      .where(inArray(appsTable.teamId, ids)),
    db
      .selectDistinct({
        teamId: databasesTable.teamId,
        serverId: databasesTable.serverId,
      })
      .from(databasesTable)
      .where(inArray(databasesTable.teamId, ids)),
    db
      .select({
        teamId: ipAssignments.teamId,
        serverId: ipAssignments.serverId,
      })
      .from(ipAssignments)
      .where(and(inArray(ipAssignments.teamId, ids), heldByTeam)),
  ]);
  const byTeam = new Map(quotas.map((q) => [q.teamId, q]));
  const seen = new Map(
    [...apps, ...dbs, ...ips].map((p) => [`${p.teamId}|${p.serverId}`, p]),
  );
  return [...seen.values()].map((p) => ({
    serverId: p.serverId,
    quota: byTeam.get(p.teamId)!,
  }));
}

/** What each server can still sell to a team not on it; one with no specs is left out. */
export async function serverRooms(
  serverIds: string[],
  exceptTeamId?: string,
): Promise<Map<string, Room>> {
  if (!serverIds.length) return new Map();
  const [rows, ratio, placed] = await Promise.all([
    getDb()
      .select()
      .from(serversTable)
      .where(inArray(serversTable.id, serverIds)),
    quotaCpuOvercommit(),
    quotaPlacements(),
  ]);
  const rooms = new Map<string, Room>();
  for (const s of rows) {
    const room = sellable(s, ratio);
    if (room) rooms.set(s.id, room);
  }
  for (const { serverId, quota } of placed) {
    const room = rooms.get(serverId);
    if (!room || quota.teamId === exceptTeamId) continue;
    room.cpuMillis -= quota.cpuMillis ?? 0;
    room.memoryMb -= quota.memoryMb ?? 0;
    room.diskGb -= quota.diskGb ?? 0;
  }
  return rooms;
}

// RAM and disk are never sold twice; CPU up to the instance's ratio, already in the room.
function shortfall(quota: TeamQuota, room?: Room): Shortfall | null {
  const { cpuMillis, memoryMb, diskGb } = quota;
  if (cpuMillis == null && memoryMb == null && diskGb == null) return null;
  if (!room) return "noSpecs";
  if (memoryMb != null && memoryMb > room.memoryMb) return "memory";
  if (diskGb != null && diskGb > room.diskGb) return "disk";
  if (cpuMillis != null && cpuMillis > room.cpuMillis) return "cpu";
  return null;
}

function quotaFits(quota: TeamQuota, room?: Room): boolean {
  return shortfall(quota, room) === null;
}

/** Throws naming every server of `servers` the quota does not fit, and why. */
function noRoom(
  quota: TeamQuota,
  servers: { id: string; name: string }[],
  rooms: Map<string, Room>,
  refused?: Map<string, ServerRefusal | "unavailable">,
) {
  const short = servers.flatMap((s) => {
    const why = refused?.get(s.id) ?? shortfall(quota, rooms.get(s.id));
    return why ? [{ server: s.name, why }] : [];
  });
  return userError("teams.quota.noRoom", {
    servers: (locale) =>
      short
        .map(({ server, why }) =>
          translateError(locale, `teams.quota.room.${why}`, { server }),
        )
        .join("; "),
  });
}

/** Where the team runs, and where it holds a dedicated IP: its ports are published there alone. */
async function serversOfTeam(teamId: string) {
  const db = getDb();
  const [apps, dbs, ips] = await Promise.all([
    db
      .selectDistinct({ id: appsTable.serverId })
      .from(appsTable)
      .where(eq(appsTable.teamId, teamId)),
    db
      .selectDistinct({ id: databasesTable.serverId })
      .from(databasesTable)
      .where(eq(databasesTable.teamId, teamId)),
    db
      .selectDistinct({ id: ipAssignments.serverId })
      .from(ipAssignments)
      .where(and(eq(ipAssignments.teamId, teamId), heldByTeam)),
  ]);
  const runs = new Set([...apps, ...dbs].map((r) => r.id));
  const holds = new Set(ips.map((r) => r.id));
  return { runs, holds, all: [...new Set([...runs, ...holds])] };
}

// Where it runs wins, first where it holds an IP too; with nothing running yet, where its IP is.
function homeOf<S extends { id: string }>(
  { runs, holds }: Awaited<ReturnType<typeof serversOfTeam>>,
  servers: S[],
): S[] {
  const running = servers.filter((s) => runs.has(s.id));
  const holding = (list: S[]) => list.filter((s) => holds.has(s.id));
  return (
    [holding(running), running, holding(servers)].find((l) => l.length) ?? []
  );
}

async function plannedServer(teamId: string): Promise<string | null> {
  const [team] = await getDb()
    .select({ id: teamsTable.plannedServerId })
    .from(teamsTable)
    .where(eq(teamsTable.id, teamId));
  return team?.id ?? null;
}

/** A bigger quota that does not fit a server the team runs on is refused, nothing changed. */
export async function assertQuotaFits(
  teamId: string,
  quota: TeamQuota,
): Promise<void> {
  if (!(await isHostingProfile())) return;
  const old = await readTeamQuota(teamId);
  const grows = (["cpuMillis", "memoryMb", "diskGb"] as const).some(
    (f) => (quota[f] ?? 0) > (old?.[f] ?? 0),
  );
  if (!grows) return;
  const { all: ids } = await serversOfTeam(teamId);
  if (!ids.length) return;
  const [servers, rooms] = await Promise.all([
    getDb()
      .select({ id: serversTable.id, name: serversTable.name })
      .from(serversTable)
      .where(inArray(serversTable.id, ids)),
    serverRooms(ids, teamId),
  ]);
  if (servers.some((s) => !quotaFits(quota, rooms.get(s.id))))
    throw noRoom(quota, servers, rooms);
}

// shortcut: nothing locks the room between this read and the insert, so two creations at the same
// instant can both take the last of it; lock per server if that is ever seen.
/** Hosting's pick: the team's own server, or the one of its dedicated IP, else the one planned for it, else by quota the roomiest; null leaves the caller's, among those not refused. */
export async function placeQuotaWorkload<
  S extends { id: string; name: string },
>(teamId: string, candidates: S[]): Promise<S | null> {
  if (!candidates.length || !(await isHostingProfile())) return null;
  const quota = await readTeamQuota(teamId);
  const mine = await serversOfTeam(teamId);
  const refused = await refusedServerIds(candidates.map((s) => s.id));
  const usable = candidates.filter((s) => !refused.has(s.id));
  if (!quota) {
    const [first] = candidates;
    if (!usable.length)
      throw await refusalError(first!, refused.get(first!.id)!);
    const [home] = homeOf(mine, usable);
    if (home) return home;
    const planned = await plannedServer(teamId);
    return usable.find((s) => s.id === planned) ?? null;
  }
  const rooms = await serverRooms(
    usable.map((s) => s.id),
    teamId,
  );
  const most = (list: S[]) =>
    [...list].sort((a, b) => {
      const ra = rooms.get(a.id);
      const rb = rooms.get(b.id);
      return (
        (rb?.memoryMb ?? -Infinity) - (ra?.memoryMb ?? -Infinity) ||
        (rb?.diskGb ?? 0) - (ra?.diskGb ?? 0)
      );
    })[0]!;
  const home = homeOf(mine, usable);
  if (home.length) return most(home);
  const fit = usable.filter((s) => quotaFits(quota, rooms.get(s.id)));
  if (!fit.length) {
    const said = (await isInstanceAdmin())
      ? refused
      : new Map([...refused.keys()].map((id) => [id, "unavailable" as const]));
    throw noRoom(quota, candidates, rooms, said);
  }
  const planned = await plannedServer(teamId);
  return fit.find((s) => s.id === planned) ?? most(fit);
}

/** A hand-picked server must keep container users apart and have room for the quota, unless the team is already there. */
export async function assertQuotaServer(
  teamId: string,
  server: { id: string; name: string },
): Promise<void> {
  if (!(await isHostingProfile())) return;
  await assertNotRefused(server);
  const quota = await readTeamQuota(teamId);
  if (!quota || (await serversOfTeam(teamId)).all.includes(server.id)) return;
  const rooms = await serverRooms([server.id], teamId);
  if (!quotaFits(quota, rooms.get(server.id)))
    throw noRoom(quota, [server], rooms);
}
