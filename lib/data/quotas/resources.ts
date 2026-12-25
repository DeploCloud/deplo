import "server-only";

import { and, asc, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import {
  teamServerUsage,
  teamTraffic,
  teamWorkloadUsage,
} from "../../db/schema/control-plane/quotas";
import { requireActiveTeamId, requireTeamWide } from "../../membership";
import { appCapabilitiesForTeam } from "../node-access";
import { teamState } from "../team-lifecycle/suspension";
import { readTeamQuota, type TeamQuota } from "./quota";
import { asPriority, type Priority } from "./priority";
import { trafficMonth } from "./usage";

export interface WorkloadResourcesDTO {
  id: string;
  kind: "app" | "database";
  name: string;
  slug: string;
  priority: Priority;
  memoryMaxMb: number | null;
  memoryLowMb: number | null;
  memoryBytes: number | null;
  cpuMillis: number | null;
}

export interface TeamUsageDTO {
  cpuMillis: number;
  memoryBytes: number;
  diskBytes: number;
  trafficInBytes: number;
  trafficOutBytes: number;
  sampledAt: string;
}

export interface TeamResourcesDTO {
  quota: TeamQuota | null;
  /** Null while nothing has measured the team. */
  usage: TeamUsageDTO | null;
  appCount: number;
  databaseCount: number;
  workloads: WorkloadResourcesDTO[];
}

/** Null while nothing has sampled the team. The totals count every workload, hidden or not. */
function teamTotals(
  servers: (typeof teamServerUsage.$inferSelect)[],
  workloads: (typeof teamWorkloadUsage.$inferSelect)[],
  traffic: typeof teamTraffic.$inferSelect | undefined,
): TeamUsageDTO | null {
  const sampledAt = [...servers, ...workloads]
    .map((r) => r.sampledAt)
    .sort()
    .at(-1);
  if (!sampledAt) return null;
  return {
    cpuMillis: workloads.reduce((n, w) => n + w.cpuMillis, 0),
    memoryBytes: workloads.reduce((n, w) => n + w.memoryBytes, 0),
    diskBytes: servers.reduce((n, s) => n + s.diskBytes, 0),
    trafficInBytes: traffic?.bytesIn ?? 0,
    trafficOutBytes: traffic?.bytesOut ?? 0,
    sampledAt,
  };
}

type TeamTrafficUsage = Pick<
  TeamUsageDTO,
  "trafficInBytes" | "trafficOutBytes"
> & {
  [K in "cpuMillis" | "memoryBytes" | "diskBytes" | "sampledAt"]: null;
};

export interface TeamUsageReading {
  quota: TeamQuota | null;
  /** Null while nothing measured the team. A past month kept its traffic alone. */
  usage: TeamUsageDTO | TeamTrafficUsage | null;
  appCount: number;
  databaseCount: number;
}

/** Ungated, for the hosting engine: the caller holds its own gate. The counts are always today's. */
export async function readTeamUsage(
  teamId: string,
  month: "current" | "previous",
  now = new Date(),
): Promise<TeamUsageReading> {
  await teamState(teamId);
  const db = getDb();
  const at = new Date(now);
  if (month === "previous") at.setUTCDate(0);
  const [{ quota, servers, readings, traffic }, appCount, databaseCount] =
    await Promise.all([
      usageRows(teamId, trafficMonth(at)),
      db.$count(appsTable, eq(appsTable.teamId, teamId)),
      db.$count(databasesTable, eq(databasesTable.teamId, teamId)),
    ]);
  const past = traffic && {
    cpuMillis: null,
    memoryBytes: null,
    diskBytes: null,
    trafficInBytes: traffic.bytesIn,
    trafficOutBytes: traffic.bytesOut,
    sampledAt: null,
  };
  return {
    quota,
    usage:
      month === "current"
        ? teamTotals(servers, readings, traffic)
        : (past ?? null),
    appCount,
    databaseCount,
  };
}

async function usageRows(teamId: string, month: string) {
  const db = getDb();
  const [quota, servers, readings, [traffic]] = await Promise.all([
    readTeamQuota(teamId),
    db.select().from(teamServerUsage).where(eq(teamServerUsage.teamId, teamId)),
    db
      .select()
      .from(teamWorkloadUsage)
      .where(eq(teamWorkloadUsage.teamId, teamId)),
    db
      .select()
      .from(teamTraffic)
      .where(and(eq(teamTraffic.teamId, teamId), eq(teamTraffic.month, month))),
  ]);
  return { quota, servers, readings, traffic };
}

/** The active team's plan and what it uses: what the Resources page shows its members. */
export async function teamResources(): Promise<TeamResourcesDTO> {
  await requireTeamWide("resources");
  const teamId = await requireActiveTeamId();
  const db = getDb();
  const [{ quota, servers, readings, traffic }, apps, dbs] = await Promise.all([
    usageRows(teamId, trafficMonth(new Date())),
    db
      .select({
        id: appsTable.id,
        name: appsTable.name,
        slug: appsTable.slug,
        priority: appsTable.resourcePriority,
        memoryMaxMb: appsTable.resourceMemLimitMb,
        memoryLowMb: appsTable.resourceMemReservationMb,
        folderId: appsTable.folderId,
        projectId: appsTable.projectId,
        environmentId: appsTable.environmentId,
      })
      .from(appsTable)
      .where(eq(appsTable.teamId, teamId))
      .orderBy(asc(appsTable.name)),
    db
      .select({
        id: databasesTable.id,
        name: databasesTable.name,
        slug: databasesTable.host,
        priority: databasesTable.resourcePriority,
        memoryMaxMb: databasesTable.resourceMemLimitMb,
        memoryLowMb: databasesTable.resourceMemReservationMb,
      })
      .from(databasesTable)
      .where(eq(databasesTable.teamId, teamId))
      .orderBy(asc(databasesTable.name)),
  ]);
  // A private folder's App stays out of sight here too.
  const reach = await appCapabilitiesForTeam(teamId, apps);
  const read = new Map(readings.map((r) => [r.workloadId, r]));
  const row =
    (kind: "app" | "database") =>
    (w: (typeof dbs)[number]): WorkloadResourcesDTO => ({
      id: w.id,
      kind,
      name: w.name,
      slug: w.slug,
      priority: asPriority(w.priority),
      memoryMaxMb: w.memoryMaxMb,
      memoryLowMb: w.memoryLowMb,
      memoryBytes: read.get(w.id)?.memoryBytes ?? null,
      cpuMillis: read.get(w.id)?.cpuMillis ?? null,
    });
  return {
    quota,
    usage: teamTotals(servers, readings, traffic),
    appCount: apps.length,
    databaseCount: dbs.length,
    workloads: [
      ...apps.filter((a) => reach.get(a.id)?.length).map(row("app")),
      ...dbs.map(row("database")),
    ],
  };
}
