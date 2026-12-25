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

/** The active team's plan and what it uses: what the Resources page shows its members. */
export async function teamResources(): Promise<TeamResourcesDTO> {
  await requireTeamWide("resources");
  const teamId = await requireActiveTeamId();
  const db = getDb();
  const [quota, apps, dbs, servers, readings, [traffic]] = await Promise.all([
    readTeamQuota(teamId),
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
    db.select().from(teamServerUsage).where(eq(teamServerUsage.teamId, teamId)),
    db
      .select()
      .from(teamWorkloadUsage)
      .where(eq(teamWorkloadUsage.teamId, teamId)),
    db
      .select()
      .from(teamTraffic)
      .where(
        and(
          eq(teamTraffic.teamId, teamId),
          eq(teamTraffic.month, trafficMonth(new Date())),
        ),
      ),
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
