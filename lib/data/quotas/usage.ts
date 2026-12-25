import "server-only";

import { randomBytes } from "node:crypto";
import { hostname } from "node:os";

import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { backupRuns as backupRunsTable } from "../../db/schema/control-plane/backups";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { appPreviews as appPreviewsTable } from "../../db/schema/control-plane/deployments";
import {
  teamQuotas,
  teamServerUsage,
  teamTraffic,
  teamWorkloadUsage,
} from "../../db/schema/control-plane/quotas";
import { appNetwork, previewNetwork } from "../../deploy/network";
import type { TeamTraffic } from "../../agent/gen/index.deplo.agent.v1";
import { connectAgent } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import {
  QUOTA_BANDWIDTH_CAPABILITY,
  VOLUME_USAGE_CAPABILITY,
} from "../../infra/agent-client/hello-capabilities";
import {
  latestContainerSample,
  MEMBER_FRESH_MS,
} from "../../monitoring/container-history";
import { dispatchAlert } from "../../notify/dispatch";
import { localized } from "../../notify/text";
import {
  acquireLease,
  releaseLease,
  TEAM_USAGE_LEASE,
} from "../../scheduler/lease";
import { instanceFrozen } from "../deplo-move/freeze";
import { volumeNamesFor } from "../servers/disk-usage";

const GIB = 1024 ** 3;
const WARN_AT = 0.8;
const TICK_MS = 5 * 60 * 1000;

/** The month traffic counts in, in UTC: "2026-12". */
export function trafficMonth(at: Date): string {
  return at.toISOString().slice(0, 7);
}

/** The App and database rows of these teams: where each one runs. */
async function workloadsOf(teamIds: string[]) {
  const db = getDb();
  const [apps, dbs] = await Promise.all([
    db
      .select({
        id: appsTable.id,
        teamId: appsTable.teamId,
        serverId: appsTable.serverId,
        environmentId: appsTable.environmentId,
      })
      .from(appsTable)
      .where(inArray(appsTable.teamId, teamIds)),
    db
      .select({
        id: databasesTable.id,
        teamId: databasesTable.teamId,
        serverId: databasesTable.serverId,
        environmentId: databasesTable.environmentId,
      })
      .from(databasesTable)
      .where(inArray(databasesTable.teamId, teamIds)),
  ]);
  return { apps, dbs };
}

type Workloads = Awaited<ReturnType<typeof workloadsOf>>;

async function diskByTeam(
  conn: AgentConnection,
  { apps, dbs }: Workloads,
  teamIds: string[],
): Promise<Map<string, number>> {
  const volumes = await volumeNamesFor(
    apps.map((a) => a.id),
    dbs.map((d) => d.id),
  );
  const names = new Map<string, string[]>(teamIds.map((t) => [t, []]));
  for (const w of [...apps, ...dbs])
    names.get(w.teamId)!.push(...(volumes.get(w.id) ?? []));
  const usage = await conn.volumeUsage([...names.values()].flat());
  return new Map(
    [...names].map(([t, list]) => [
      t,
      list.reduce((sum, n) => sum + (usage.get(n) ?? 0), 0),
    ]),
  );
}

/** Every network of the team on that server: its Environments', its top level's, its previews'. */
async function teamNetworksOn(
  teamId: string,
  serverId: string,
  { apps, dbs }: Workloads,
): Promise<string[]> {
  const previews = await getDb()
    .select({ deployKey: appPreviewsTable.deployKey })
    .from(appPreviewsTable)
    .innerJoin(appsTable, eq(appsTable.id, appPreviewsTable.appId))
    .where(
      and(
        eq(appsTable.teamId, teamId),
        eq(appsTable.serverId, serverId),
        isNull(appPreviewsTable.tornDownAt),
      ),
    );
  return [
    ...new Set([
      ...[...apps, ...dbs].filter((w) => w.teamId === teamId).map(appNetwork),
      ...previews.map((p) => previewNetwork(p.deployKey)),
    ]),
  ].sort();
}

// Count only: a bandwidth of 0 puts no ceiling on the team.
async function trafficByTeam(
  conn: AgentConnection,
  serverId: string,
  workloads: Workloads,
  teamIds: string[],
): Promise<Map<string, TeamTraffic>> {
  for (const teamId of teamIds)
    await teamNetworksOn(teamId, serverId, workloads)
      .then((networks) =>
        conn.applyTeamBandwidth({ teamId, bandwidthMbit: 0, networks }),
      )
      .catch((e) =>
        console.warn(`[deplo] traffic of ${teamId} on ${serverId}:`, e),
      );
  const out = new Map<string, TeamTraffic>();
  for (const u of await conn.teamUsage(teamIds))
    if (u.traffic) out.set(u.teamId, u.traffic);
  return out;
}

/** A counter that changed id was reset: everything it holds is new. */
function delta(
  prevId: string,
  prev: number,
  id: string,
  value: number,
): number {
  return prevId === id ? Math.max(0, value - prev) : value;
}

async function recordServerUsage(
  teamId: string,
  serverId: string,
  diskBytes: number | undefined,
  t: TeamTraffic | undefined,
  now: Date,
): Promise<void> {
  if (diskBytes === undefined && !t) return;
  await getDb().transaction(async (tx) => {
    const [prev] = await tx
      .select()
      .from(teamServerUsage)
      .where(
        and(
          eq(teamServerUsage.teamId, teamId),
          eq(teamServerUsage.serverId, serverId),
        ),
      );
    // A counter never read before is a baseline: after a Deplo move it already holds months already billed.
    if (t && prev?.counterId) {
      const bytesIn = delta(
        prev.counterId,
        prev.counterIn,
        t.counterId,
        t.bytesIn,
      );
      const bytesOut = delta(
        prev.counterId,
        prev.counterOut,
        t.counterId,
        t.bytesOut,
      );
      if (bytesIn || bytesOut)
        await tx
          .insert(teamTraffic)
          .values({
            teamId,
            month: trafficMonth(now),
            bytesIn,
            bytesOut,
          })
          .onConflictDoUpdate({
            target: [teamTraffic.teamId, teamTraffic.month],
            set: {
              bytesIn: sql`${teamTraffic.bytesIn} + ${bytesIn}`,
              bytesOut: sql`${teamTraffic.bytesOut} + ${bytesOut}`,
            },
          });
    }
    // What was not measured this time keeps its last value.
    const row = {
      diskBytes,
      counterId: t?.counterId,
      counterIn: t?.bytesIn,
      counterOut: t?.bytesOut,
      sampledAt: now.toISOString(),
    };
    await tx
      .insert(teamServerUsage)
      .values({ teamId, serverId, ...row })
      .onConflictDoUpdate({
        target: [teamServerUsage.teamId, teamServerUsage.serverId],
        set: row,
      });
  });
}

async function sampleServer(
  serverId: string,
  teamIds: string[],
  workloads: Workloads,
  now: Date,
): Promise<void> {
  const conn = await connectAgent(serverId);
  try {
    const { capabilities } = await conn.hello();
    const warn = (what: string) => (e: unknown) => {
      console.warn(`[deplo] team ${what} on ${serverId}:`, e);
      return undefined;
    };
    const disk = capabilities.includes(VOLUME_USAGE_CAPABILITY)
      ? await diskByTeam(conn, workloads, teamIds).catch(warn("disk"))
      : undefined;
    const traffic = capabilities.includes(QUOTA_BANDWIDTH_CAPABILITY)
      ? await trafficByTeam(conn, serverId, workloads, teamIds).catch(
          warn("traffic"),
        )
      : undefined;
    for (const teamId of teamIds)
      await recordServerUsage(
        teamId,
        serverId,
        disk?.get(teamId),
        traffic?.get(teamId),
        now,
      ).catch(warn(`usage of ${teamId}`));
  } finally {
    conn.close();
  }
}

/** The last container reading of a team's Apps and databases; one gone quiet has none. */
async function recordWorkloads(
  teamId: string,
  { apps, dbs }: Workloads,
  now: Date,
): Promise<void> {
  const rows = [...apps, ...dbs].flatMap((w) => {
    if (w.teamId !== teamId) return [];
    const s = latestContainerSample(w.id);
    if (!s || now.getTime() - s.ts > MEMBER_FRESH_MS) return [];
    return {
      workloadId: w.id,
      teamId,
      serverId: w.serverId,
      // Docker's 100% is one core.
      cpuMillis: Math.round(s.cpu * 10),
      memoryBytes: s.memUsed,
      sampledAt: now.toISOString(),
    };
  });
  await getDb().transaction(async (tx) => {
    await tx
      .delete(teamWorkloadUsage)
      .where(eq(teamWorkloadUsage.teamId, teamId));
    if (rows.length) await tx.insert(teamWorkloadUsage).values(rows);
  });
}

async function diskUsed(teamId: string): Promise<number> {
  const [row] = await getDb()
    .select({
      bytes: sql<number>`coalesce(sum(${teamServerUsage.diskBytes}), 0)::float8`,
    })
    .from(teamServerUsage)
    .where(eq(teamServerUsage.teamId, teamId));
  return Number(row.bytes);
}

async function backupUsed(teamId: string): Promise<number> {
  const [row] = await getDb()
    .select({
      bytes: sql<number>`coalesce(sum(${backupRunsTable.sizeBytes}), 0)::float8`,
    })
    .from(backupRunsTable)
    .where(
      and(
        eq(backupRunsTable.teamId, teamId),
        eq(backupRunsTable.status, "success"),
      ),
    );
  return Number(row.bytes);
}

async function warnAt80(
  teamId: string,
  measure: "disk" | "backup",
  used: number,
  soldGb: number | null,
): Promise<void> {
  const high = !!soldGb && used >= WARN_AT * soldGb * GIB;
  const column = measure === "disk" ? "diskWarned" : "backupWarned";
  const [crossed] = await getDb()
    .update(teamQuotas)
    .set({ [column]: high })
    .where(and(eq(teamQuotas.teamId, teamId), ne(teamQuotas[column], high)))
    .returning({ teamId: teamQuotas.teamId });
  if (!crossed || !high) return;
  dispatchAlert({
    teamId,
    key: "team_usage_high",
    ...localized((t) => ({
      title: t(`teamUsage.${measure}.title`),
      body: t(`teamUsage.${measure}.body`),
    })),
    path: "/settings/resources",
  });
}

/** One pass over every team with a quota: what it uses, and the 80% alert. */
export async function sampleTeamUsage(now = new Date()): Promise<void> {
  const db = getDb();
  const quotas = await db.select().from(teamQuotas);
  if (!quotas.length) return;
  const ids = quotas.map((q) => q.teamId);
  const workloads = await workloadsOf(ids);
  // A server the team left is read once more, so its disk there drops to what is left.
  const sampled = await db
    .select({
      teamId: teamServerUsage.teamId,
      serverId: teamServerUsage.serverId,
    })
    .from(teamServerUsage)
    .where(inArray(teamServerUsage.teamId, ids));
  const byServer = new Map<string, Set<string>>();
  for (const p of [...workloads.apps, ...workloads.dbs, ...sampled])
    byServer.set(
      p.serverId,
      (byServer.get(p.serverId) ?? new Set()).add(p.teamId),
    );
  for (const [serverId, teams] of byServer) {
    const here = {
      apps: workloads.apps.filter((a) => a.serverId === serverId),
      dbs: workloads.dbs.filter((d) => d.serverId === serverId),
    };
    await sampleServer(serverId, [...teams], here, now).catch((e) =>
      console.warn(`[deplo] team usage on ${serverId}:`, e),
    );
  }
  for (const q of quotas) {
    // One team's failure, one deleted mid-run included, costs the others nothing.
    const warn = (what: string) => (e: unknown) =>
      console.warn(`[deplo] team ${what} of ${q.teamId}:`, e);
    await recordWorkloads(q.teamId, workloads, now).catch(warn("workloads"));
    await diskUsed(q.teamId)
      .then((used) => warnAt80(q.teamId, "disk", used, q.diskGb))
      .catch(warn("disk alert"));
    await backupUsed(q.teamId)
      .then((used) => warnAt80(q.teamId, "backup", used, q.backupGb))
      .catch(warn("backup alert"));
  }
}

// The lease keeps two processes from adding the same traffic twice.
async function runTeamUsageSample(): Promise<void> {
  if (await instanceFrozen()) return;
  const owner = `${hostname()}:${process.pid}:${randomBytes(4).toString("hex")}`;
  if (!(await acquireLease(TEAM_USAGE_LEASE, owner))) return;
  try {
    await sampleTeamUsage();
  } finally {
    await releaseLease(TEAM_USAGE_LEASE, owner);
  }
}

export function startTeamUsageSampler(): void {
  const g = globalThis as { __deploTeamUsage?: boolean };
  if (g.__deploTeamUsage) return;
  g.__deploTeamUsage = true;
  const run = () =>
    void runTeamUsageSample().catch((e) =>
      console.error("[deplo] team usage sample failed:", e),
    );
  setInterval(run, TICK_MS).unref?.();
  setTimeout(run, 90_000).unref?.();
}
