import "server-only";

import { hostname } from "node:os";
import { randomBytes } from "node:crypto";

import {
  and,
  eq,
  inArray,
  isNotNull,
  isNull,
  lte,
  notExists,
  sql,
} from "drizzle-orm";

import { getDb } from "../db/client";
import { apps as appsTable } from "../db/schema/control-plane/apps";
import { backups as backupsTable } from "../db/schema/control-plane/backups";
import { databases as databasesTable } from "../db/schema/control-plane/databases";
import { teams as teamsTable } from "../db/schema/control-plane/identity";
import { assembleBackup } from "../data/backups/rows";
import type { Backup } from "../types/backup";
import {
  reconcileInFlightBackupRuns,
  sweepOrphanedBackupArtifacts,
} from "../data/backups/orphan-sweep";
import { runScheduledBackup } from "../data/backups/run-now";
import { drainBackupSweeps } from "../data/teams/backup-sweeps";
import {
  cronMatchesInZone,
  dedupeKeyFor,
  nextCronRunInZone,
} from "../crons/cron-tz";
import {
  acquireLease,
  releaseLease,
  BACKUP_SCHEDULER_LEASE,
  LEASE_STALE_MS,
} from "../scheduler/lease";
import { instanceFrozen } from "../data/deplo-move/freeze";
import { schedulesPaused } from "../data/deplo-move/schedules";

const TICK_MS = 60_000;

const ORPHAN_SWEEP_EVERY_MS = 24 * 60 * 60_000;
// ponytail: "quieter" is a fixed 15 min off the scheduled minute's burst; read the server's load if that falls short.
const PAUSE_RETRY_MS = 15 * 60_000;

function makeOwner(): string {
  return `${hostname()}:${process.pid}:${randomBytes(4).toString("hex")}`;
}

interface SchedulerState {
  started: boolean;
  timer: ReturnType<typeof setInterval> | null;
  owner: string;
  lastFired: Map<string, { key: string; at: number }>;
  ticking: boolean;
  lastTickAt: Date | null;
  lastOrphanSweepAt: number;
  /** One backup at a time per server, keyed by the server its target runs on. */
  lanes: Map<string, Promise<void>>;
}

const STATE_KEY = Symbol.for("deplo.backup.scheduler");
const g = globalThis as unknown as { [STATE_KEY]?: SchedulerState };
const state: SchedulerState = (g[STATE_KEY] ??= {
  started: false,
  timer: null,
  owner: makeOwner(),
  lastFired: new Map(),
  ticking: false,
  lastTickAt: null,
  lastOrphanSweepAt: 0,
  lanes: new Map(),
});
state.lanes ??= new Map();

export async function runSchedulerTick(now: Date = new Date()): Promise<void> {
  if (await instanceFrozen()) return;
  if (state.ticking) return;
  state.ticking = true;
  let answered = true;
  try {
    // Paused after a Deplo move: the tick still moves lastTickAt on, so turning it on replays nothing.
    if (await schedulesPaused()) return;
    const held = await acquireLease(BACKUP_SCHEDULER_LEASE, state.owner, now);
    if (!held) {
      answered = false;
      return;
    }
    await reconcileInFlightBackupRuns();

    const minutes: Date[] = [];
    // No last tick is a restart: a nightly backup whose minute fell in it still runs.
    const floor = Math.max(
      (state.lastTickAt?.getTime() ?? 0) + TICK_MS,
      now.getTime() - LEASE_STALE_MS,
    );
    for (let t = floor; t < now.getTime(); t += TICK_MS) {
      minutes.push(new Date(t));
    }
    minutes.push(now);
    const enabledRows = await getDb()
      .select()
      .from(backupsTable)
      .where(
        and(
          eq(backupsTable.enabled, true),
          // A suspended team's or App's schedules wait for its reactivation.
          notExists(
            getDb()
              .select({ one: sql`1` })
              .from(teamsTable)
              .where(
                and(
                  eq(teamsTable.id, backupsTable.teamId),
                  isNotNull(teamsTable.suspendedAt),
                ),
              ),
          ),
          notExists(
            getDb()
              .select({ one: sql`1` })
              .from(appsTable)
              .where(
                and(
                  eq(appsTable.id, backupsTable.appId),
                  isNotNull(appsTable.suspendedAt),
                ),
              ),
          ),
        ),
      );
    const enabled = new Map(enabledRows.map((r) => [r.id, assembleBackup(r)]));
    const due: { backup: Backup; firedFor: string }[] = [];
    for (const b of enabled.values()) {
      if (!b.schedule) continue;
      let fireAt: Date | undefined;
      try {
        fireAt = minutes
          .filter((m) => cronMatchesInZone(b.schedule, m, b.timezone || "UTC"))
          .pop();
      } catch (e) {
        console.warn(
          `[backups] schedule ${b.id} has an unusable timezone ${b.timezone}: ` +
            `${e instanceof Error ? e.message : String(e)}`,
        );
        continue;
      }
      if (!fireAt) continue;
      // A minute already past: it ran before the restart, or on the instance that held the lease.
      if (
        fireAt !== now &&
        Date.parse(b.lastRunAt ?? b.createdAt) >=
          Math.floor(fireAt.getTime() / TICK_MS) * TICK_MS
      )
        continue;
      const firedFor = dedupeKeyFor(b.schedule, fireAt, b.timezone || "UTC");
      if (state.lastFired.get(b.id)?.key === firedFor) continue;
      due.push({ backup: b, firedFor });
    }

    for (const { backup: b, firedFor } of due)
      state.lastFired.set(b.id, { key: firedFor, at: now.getTime() });
    if (due.length > 0)
      await getDb()
        .update(backupsTable)
        .set({ queuedAt: now.toISOString() })
        .where(
          and(
            inArray(
              backupsTable.id,
              due.map((d) => d.backup.id),
            ),
            isNull(backupsTable.queuedAt),
          ),
        );
    await drainQueue(now);

    for (const [id, seen] of state.lastFired) {
      if (now.getTime() - seen.at > LEASE_STALE_MS) state.lastFired.delete(id);
    }

    if (now.getTime() - state.lastOrphanSweepAt > ORPHAN_SWEEP_EVERY_MS) {
      state.lastOrphanSweepAt = now.getTime();
      try {
        await drainBackupSweeps();
        await sweepOrphanedBackupArtifacts();
      } catch (e) {
        console.warn(
          `[backups] orphan sweep failed: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }
  } catch (e) {
    answered = false;
    throw e;
  } finally {
    // A tick that failed or held no lease leaves its minutes for the next one, or a blip at 03:00 skips the nightly backup.
    if (answered) state.lastTickAt = now;
    state.ticking = false;
  }
}

// Due backups wait in the table, so a restart or a long run on one server loses none of them.
async function drainQueue(now: Date): Promise<void> {
  if ((await instanceFrozen()) || (await schedulesPaused())) return;
  if (!(await acquireLease(BACKUP_SCHEDULER_LEASE, state.owner, now))) return;
  const rows = await getDb()
    .select({
      backup: backupsTable,
      serverId: sql<
        string | null
      >`coalesce(${appsTable.serverId}, ${databasesTable.serverId})`,
    })
    .from(backupsTable)
    .leftJoin(appsTable, eq(appsTable.id, backupsTable.appId))
    .leftJoin(databasesTable, eq(databasesTable.id, backupsTable.databaseId))
    .where(
      and(
        eq(backupsTable.enabled, true),
        lte(backupsTable.queuedAt, now.toISOString()),
      ),
    )
    .orderBy(backupsTable.queuedAt);
  for (const r of rows) {
    const lane = r.serverId ?? "";
    if (state.lanes.has(lane)) continue;
    state.lanes.set(
      lane,
      runLane(lane, assembleBackup(r.backup), r.backup.secondTry, now),
    );
  }
}

async function runLane(
  lane: string,
  b: Backup,
  secondTry: boolean,
  now: Date,
): Promise<void> {
  try {
    const [claimed] = await getDb()
      .update(backupsTable)
      .set({ queuedAt: null })
      .where(and(eq(backupsTable.id, b.id), isNotNull(backupsTable.queuedAt)))
      .returning({ id: backupsTable.id });
    if (!claimed) return;
    const retry =
      (await runScheduledBackup(b, { secondTry })) && !secondTry
        ? pauseRetryAt(b, now)
        : undefined;
    await getDb()
      .update(backupsTable)
      .set({
        secondTry: retry !== undefined,
        ...(retry ? { queuedAt: new Date(retry).toISOString() } : {}),
      })
      // Turned off while it ran: nothing is left waiting for the day it is turned on again.
      .where(and(eq(backupsTable.id, b.id), eq(backupsTable.enabled, true)));
  } catch (e) {
    console.warn(
      `[backups] scheduled backup ${b.id} errored: ${e instanceof Error ? e.message : String(e)}`,
    );
  } finally {
    state.lanes.delete(lane);
    await drainQueue(now).catch((e) =>
      console.warn(
        `[backups] queue drain failed: ${e instanceof Error ? e.message : String(e)}`,
      ),
    );
  }
}

/** Off the scheduled minute's burst, unless the next scheduled run comes first: that run is then the second try. */
function pauseRetryAt(b: Backup, now: Date): number | null {
  const at = now.getTime() + PAUSE_RETRY_MS;
  const next = nextCronRunInZone(b.schedule!, now, b.timezone || "UTC", 1);
  return next && next.getTime() <= at ? null : at;
}

export async function releaseBackupSchedulerLease(): Promise<void> {
  await releaseLease(BACKUP_SCHEDULER_LEASE, state.owner);
}

export function startBackupScheduler(): void {
  if (state.started) return;
  state.started = true;
  const timer = setInterval(() => {
    void runSchedulerTick();
  }, TICK_MS);
  if (typeof timer.unref === "function") timer.unref();
  state.timer = timer;
  void runSchedulerTick();
  console.log("[deplo] backup scheduler started");
}

export async function __stopBackupScheduler(): Promise<void> {
  if (state.timer) clearInterval(state.timer);
  state.timer = null;
  state.started = false;
  state.ticking = false;
  await __backupLanesIdle();
  state.lastFired.clear();
  state.lastTickAt = null;
  await releaseLease(BACKUP_SCHEDULER_LEASE, state.owner);
}

export async function __backupLanesIdle(): Promise<void> {
  while (state.lanes.size > 0) await Promise.all(state.lanes.values());
}
