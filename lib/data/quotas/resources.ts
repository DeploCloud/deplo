import "server-only";

import { and, asc, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import {
  teamServerUsage,
  teamTraffic,
  teamWorkloadUsage,
  workloadServerUsage,
  workloadTraffic,
} from "../../db/schema/control-plane/quotas";
import { userError } from "../../i18n/user-error";
import { requireActiveTeamId, requireTeamWide } from "../../membership";
import { appCapabilitiesForTeam } from "../node-access";
import { holdsAddresses } from "../ip-pool/held";
import { teamState } from "../team-lifecycle/suspension";
import { readTeamQuota, type TeamQuota } from "./quota";
import { asPriority, type Priority } from "./priority";
import { backupUsed, trafficMonth } from "./usage";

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
  /** Of the backups kept now; null for the previous month. */
  backupBytes: number | null;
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
  const [
    { quota, servers, readings, traffic },
    appCount,
    databaseCount,
    backupBytes,
  ] = await Promise.all([
    usageRows(teamId, monthOf(month, now)),
    db.$count(appsTable, eq(appsTable.teamId, teamId)),
    db.$count(databasesTable, eq(databasesTable.teamId, teamId)),
    month === "current" ? backupUsed(teamId) : null,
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
    backupBytes,
    appCount,
    databaseCount,
  };
}

/** Null is "not measured", never 0. A past month kept its traffic alone. */
export interface WorkloadUsageReading {
  cpuMillis: number | null;
  memoryBytes: number | null;
  diskBytes: number | null;
  trafficInBytes: number | null;
  trafficOutBytes: number | null;
  sampledAt: string | null;
}

/** One App (`prj_`) or database (`db_`) of the team. Ungated as `readTeamUsage`: the caller holds its own gate. */
export async function readWorkloadUsage(
  teamId: string,
  workloadId: string,
  month: "current" | "previous",
  now = new Date(),
): Promise<WorkloadUsageReading> {
  const db = getDb();
  const on = async (t: typeof appsTable | typeof databasesTable) =>
    db
      .select({ serverId: t.serverId })
      .from(t)
      .where(and(eq(t.id, workloadId), eq(t.teamId, teamId)));
  const [workload] = [...(await on(appsTable)), ...(await on(databasesTable))];
  if (!workload) throw userError("apps.notFound");
  const [[traffic], [last], [reading]] = await Promise.all([
    db
      .select()
      .from(workloadTraffic)
      .where(
        and(
          eq(workloadTraffic.teamId, teamId),
          eq(workloadTraffic.workloadId, workloadId),
          eq(workloadTraffic.month, monthOf(month, now)),
        ),
      ),
    db
      .select()
      .from(workloadServerUsage)
      .where(
        and(
          eq(workloadServerUsage.workloadId, workloadId),
          eq(workloadServerUsage.serverId, workload.serverId),
          eq(workloadServerUsage.teamId, teamId),
        ),
      ),
    db
      .select()
      .from(teamWorkloadUsage)
      .where(
        and(
          eq(teamWorkloadUsage.workloadId, workloadId),
          eq(teamWorkloadUsage.teamId, teamId),
        ),
      ),
  ]);
  const current = month === "current";
  return {
    cpuMillis: current ? (reading?.cpuMillis ?? null) : null,
    memoryBytes: current ? (reading?.memoryBytes ?? null) : null,
    diskBytes: current ? (last?.diskBytes ?? null) : null,
    trafficInBytes: traffic?.bytesIn ?? null,
    trafficOutBytes: traffic?.bytesOut ?? null,
    sampledAt: current ? (last?.sampledAt ?? null) : null,
  };
}

function monthOf(month: "current" | "previous", now: Date): string {
  const at = new Date(now);
  if (month === "previous") at.setUTCDate(0);
  return trafficMonth(at);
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

/** Whether the active team has a Resources page: something limits it, or it holds addresses of its own. */
export async function hasTeamResources(): Promise<boolean> {
  const teamId = await requireActiveTeamId();
  return (
    (await readTeamQuota(teamId)) !== null || (await holdsAddresses(teamId))
  );
}

/** The active team's limits and what it uses: what the Resources page shows its members. */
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
