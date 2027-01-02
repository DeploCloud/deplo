import "server-only";

import { randomBytes } from "node:crypto";
import { hostname } from "node:os";

import { and, eq, inArray, ne, notExists, or, sql } from "drizzle-orm";

import { getDb, type DbTx } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { backupRuns as backupRunsTable } from "../../db/schema/control-plane/backups";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import {
  teamQuotas,
  teamServerUsage,
  teamTraffic,
  teamWorkloadUsage,
  workloadServerUsage,
  workloadTraffic,
} from "../../db/schema/control-plane/quotas";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import type {
  TeamTraffic,
  TeamUsage,
} from "../../agent/gen/index.deplo.agent.v1";
import { connectAgent } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import {
  QUOTA_BANDWIDTH_CAPABILITY,
  QUOTA_BANDWIDTH_WORKLOADS_CAPABILITY,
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
import { isOriginProfile } from "../origin/profile";
import { bytesByWorkload, volumeNamesFor } from "../servers/disk-usage";
import { teamNetworksOn } from "../ip-pool/binding";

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

/** Bytes on disk of each workload; one whose volumes do not exist yet has 0. */
async function diskByWorkload(
  conn: AgentConnection,
  { apps, dbs }: Workloads,
): Promise<Map<string, number>> {
  const volumes = await volumeNamesFor(
    apps.map((a) => a.id),
    dbs.map((d) => d.id),
  );
  return bytesByWorkload(
    volumes,
    await conn.volumeUsage([...volumes.values()].flat()),
  );
}

/** What was last read on this server, by workload: those that left it included. */
async function lastReadings(serverId: string, teamIds: string[]) {
  const rows = await getDb()
    .select()
    .from(workloadServerUsage)
    .where(
      and(
        eq(workloadServerUsage.serverId, serverId),
        inArray(workloadServerUsage.teamId, teamIds),
      ),
    );
  return new Map(rows.map((r) => [r.workloadId, r]));
}

type Readings = Awaited<ReturnType<typeof lastReadings>>;

// Count only: a bandwidth of 0 puts no ceiling on the team.
async function trafficByTeam(
  conn: AgentConnection,
  serverId: string,
  workloads: Workloads,
  teamIds: string[],
  counted: { id: string; teamId: string }[],
): Promise<Map<string, TeamUsage>> {
  for (const teamId of teamIds)
    await teamNetworksOn(teamId, serverId, workloads)
      .then((networks) =>
        conn.applyTeamBandwidth({
          teamId,
          bandwidthMbit: 0,
          networks,
          workloads: [
            ...new Set(
              counted.filter((w) => w.teamId === teamId).map((w) => w.id),
            ),
          ].sort(),
        }),
      )
      .catch((e) =>
        console.warn(`[deplo] traffic of ${teamId} on ${serverId}:`, e),
      );
  // With no ids the agent names every team it still counts.
  const usage = await conn.teamUsage([]);
  await forgetDeletedTeams(conn, usage).catch((e) =>
    console.warn(`[deplo] deleted teams on ${serverId}:`, e),
  );
  return new Map(usage.map((u) => [u.teamId, u]));
}

async function forgetDeletedTeams(
  conn: AgentConnection,
  usage: TeamUsage[],
): Promise<void> {
  const ids = usage.map((u) => u.teamId);
  const alive = await getDb()
    .select({ id: teamsTable.id })
    .from(teamsTable)
    .where(inArray(teamsTable.id, ids));
  for (const id of ids)
    if (!alive.some((t) => t.id === id)) await conn.removeTeamBandwidth(id);
}

/** What a counter added since its last reading. One that changed id, or went back, was reset: all it holds is new. */
function added(
  prev: { counterId: string; counterIn: number; counterOut: number },
  t: TeamTraffic,
): { bytesIn: number; bytesOut: number } {
  const reset =
    prev.counterId !== t.counterId ||
    t.bytesIn < prev.counterIn ||
    t.bytesOut < prev.counterOut;
  return {
    bytesIn: reset ? t.bytesIn : t.bytesIn - prev.counterIn,
    bytesOut: reset ? t.bytesOut : t.bytesOut - prev.counterOut,
  };
}

/** False for a team deleted while it was measured: its rows would hang on nothing. Held until the transaction ends. */
async function keepTeam(tx: DbTx, teamId: string): Promise<boolean> {
  const [team] = await tx
    .select({ id: teamsTable.id })
    .from(teamsTable)
    .where(eq(teamsTable.id, teamId))
    .for("key share");
  return !!team;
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
    if (!(await keepTeam(tx, teamId))) return;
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
      const { bytesIn, bytesOut } = added(prev, t);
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

/** Each App's and database's part, beside the team's own total and never in its way. */
async function recordWorkloadUsage(
  teamId: string,
  serverId: string,
  here: { id: string; teamId: string }[],
  prev: Readings,
  disk: Map<string, number> | undefined,
  traffic: TeamUsage["workloadTraffic"],
  now: Date,
): Promise<void> {
  const mine = new Set(
    here.filter((w) => w.teamId === teamId).map((w) => w.id),
  );
  const read = new Map(
    traffic.flatMap((w) => (w.traffic ? [[w.id, w.traffic] as const] : [])),
  );
  const left = [...prev.values()].filter(
    (r) => r.teamId === teamId && !mine.has(r.workloadId),
  );
  const month = trafficMonth(now);
  const rows: (typeof workloadServerUsage.$inferInsert)[] = [];
  const months: (typeof workloadTraffic.$inferInsert)[] = [];
  for (const workloadId of new Set([
    ...mine,
    ...left.map((r) => r.workloadId),
  ])) {
    const was = prev.get(workloadId);
    const t = read.get(workloadId);
    const measured = mine.has(workloadId) ? disk?.get(workloadId) : undefined;
    if (
      measured === undefined &&
      !t &&
      (mine.has(workloadId) || was?.diskBytes == null)
    )
      continue;
    rows.push({
      workloadId,
      serverId,
      teamId,
      diskBytes: mine.has(workloadId)
        ? (measured ?? was?.diskBytes ?? null)
        : null,
      counterId: t?.counterId ?? was?.counterId,
      counterIn: t?.bytesIn ?? was?.counterIn,
      counterOut: t?.bytesOut ?? was?.counterOut,
      sampledAt: now.toISOString(),
    });
    // A first reading is a baseline, as the team's: its row of 0 says the month is measured.
    if (t)
      months.push({
        teamId,
        workloadId,
        month,
        ...(was?.counterId ? added(was, t) : { bytesIn: 0, bytesOut: 0 }),
      });
  }
  if (!rows.length) return;
  await getDb().transaction(async (tx) => {
    if (!(await keepTeam(tx, teamId))) return;
    if (months.length)
      await tx
        .insert(workloadTraffic)
        .values(months)
        .onConflictDoUpdate({
          target: [
            workloadTraffic.teamId,
            workloadTraffic.workloadId,
            workloadTraffic.month,
          ],
          set: {
            bytesIn: sql`${workloadTraffic.bytesIn} + excluded.bytes_in`,
            bytesOut: sql`${workloadTraffic.bytesOut} + excluded.bytes_out`,
          },
        });
    await tx
      .insert(workloadServerUsage)
      .values(rows)
      .onConflictDoUpdate({
        target: [workloadServerUsage.workloadId, workloadServerUsage.serverId],
        set: {
          teamId: sql`excluded.team_id`,
          diskBytes: sql`excluded.disk_bytes`,
          counterId: sql`excluded.counter_id`,
          counterIn: sql`excluded.counter_in`,
          counterOut: sql`excluded.counter_out`,
          sampledAt: sql`excluded.sampled_at`,
        },
      });
  });
}

/** A workload deleted, or given to another team, has no last reading: there it starts from a baseline. */
async function forgetGoneWorkloads(): Promise<void> {
  const db = getDb();
  const notIn = (t: typeof appsTable | typeof databasesTable) =>
    notExists(
      db
        .select({ id: t.id })
        .from(t)
        .where(
          and(
            eq(t.id, workloadServerUsage.workloadId),
            eq(t.teamId, workloadServerUsage.teamId),
          ),
        ),
    );
  await db
    .delete(workloadServerUsage)
    .where(and(notIn(appsTable), notIn(databasesTable)));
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
      ? await diskByWorkload(conn, workloads).catch(warn("disk"))
      : undefined;
    const here = [...workloads.apps, ...workloads.dbs];
    const prev = await lastReadings(serverId, teamIds);
    const perWorkload = capabilities.includes(
      QUOTA_BANDWIDTH_WORKLOADS_CAPABILITY,
    );
    const counted = perWorkload
      ? [
          ...here,
          ...[...prev.values()].map((r) => ({ ...r, id: r.workloadId })),
        ]
      : [];
    const traffic = capabilities.includes(QUOTA_BANDWIDTH_CAPABILITY)
      ? await trafficByTeam(conn, serverId, workloads, teamIds, counted).catch(
          warn("traffic"),
        )
      : undefined;
    for (const teamId of teamIds) {
      const usage = traffic?.get(teamId);
      const teamDisk =
        disk &&
        here
          .filter((w) => w.teamId === teamId)
          .reduce((sum, w) => sum + (disk.get(w.id) ?? 0), 0);
      await recordServerUsage(
        teamId,
        serverId,
        teamDisk,
        usage?.traffic,
        now,
      ).catch(warn(`usage of ${teamId}`));
      await recordWorkloadUsage(
        teamId,
        serverId,
        here,
        prev,
        disk,
        perWorkload ? (usage?.workloadTraffic ?? []) : [],
        now,
      ).catch(warn(`usage of each App of ${teamId}`));
    }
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
  // The team it was given by may still have its row.
  const ids = rows.map((r) => r.workloadId);
  await getDb().transaction(async (tx) => {
    await tx
      .delete(teamWorkloadUsage)
      .where(
        or(
          eq(teamWorkloadUsage.teamId, teamId),
          inArray(teamWorkloadUsage.workloadId, ids),
        ),
      );
    if (rows.length && (await keepTeam(tx, teamId)))
      await tx.insert(teamWorkloadUsage).values(rows);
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

/** Bytes of the backups a team keeps now. */
export async function backupUsed(teamId: string): Promise<number> {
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
  limitGb: number | null,
  hasOrigin: boolean,
): Promise<void> {
  const high = !!limitGb && used >= WARN_AT * limitGb * GIB;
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
      body: t(`teamUsage.${hasOrigin ? measure : "limit"}.body`),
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
  await forgetGoneWorkloads();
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
  const hasOrigin = await isOriginProfile();
  for (const q of quotas) {
    // One team's failure, one deleted mid-run included, costs the others nothing.
    const warn = (what: string) => (e: unknown) =>
      console.warn(`[deplo] team ${what} of ${q.teamId}:`, e);
    await recordWorkloads(q.teamId, workloads, now).catch(warn("workloads"));
    await diskUsed(q.teamId)
      .then((used) => warnAt80(q.teamId, "disk", used, q.diskGb, hasOrigin))
      .catch(warn("disk alert"));
    if (hasOrigin)
      await backupUsed(q.teamId)
        .then((used) =>
          warnAt80(q.teamId, "backup", used, q.backupGb, hasOrigin),
        )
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
