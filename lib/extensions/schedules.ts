import "server-only";

import { randomBytes } from "node:crypto";
import { hostname } from "node:os";

import type { Manifest } from "@deplocloud/sdk/manifest";
import { and, eq, gte, lt } from "drizzle-orm";

import { cronMatches } from "../backups/cron";
import { instanceFrozen } from "../data/deplo-move/freeze";
import { schedulesPaused } from "../data/deplo-move/schedules";
import { getDb } from "../db/client";
import {
  extensionInstallations,
  extensionRuns,
} from "../db/schema/control-plane/extensions";
import {
  acquireLease,
  EXTENSION_SCHEDULER_LEASE,
  releaseLease,
} from "../scheduler/lease";
import { isPaused } from "./breaker";
import { stopHost } from "./host/process";
import { reconcileHost, runWorker } from "./worker-run";

const TICK_MS = 5_000;
const minuteOf = (d: Date) => Math.floor(d.getTime() / 60_000);

interface SchedulerState {
  started: boolean;
  timer: ReturnType<typeof setInterval> | null;
  owner: string;
  ticking: boolean;
  lastFireAt: Date | null;
  // The schedules whose run still waits or runs: a slow queue must not grow by one more of each every minute.
  going: Set<string>;
}

const KEY = Symbol.for("deplo.extensions.scheduler");
const g = globalThis as unknown as { [KEY]?: SchedulerState };
const state: SchedulerState = (g[KEY] ??= {
  started: false,
  timer: null,
  owner: `${hostname()}:${process.pid}:${randomBytes(4).toString("hex")}`,
  ticking: false,
  lastFireAt: null,
  going: new Set(),
});

// What a panel before this one already fired in this minute.
async function firedIn(now: Date): Promise<Set<string>> {
  const start = minuteOf(now) * 60_000;
  const rows = await getDb()
    .select({
      id: extensionRuns.installationId,
      name: extensionRuns.mainAction,
    })
    .from(extensionRuns)
    .where(
      and(
        eq(extensionRuns.trigger, "cron"),
        gte(extensionRuns.startedAt, new Date(start).toISOString()),
        lt(extensionRuns.startedAt, new Date(start + 60_000).toISOString()),
      ),
    );
  return new Set(rows.map((r) => `${r.id}:${r.name}`));
}

/** Keeps this panel's host in step, then fires the due schedules once across every panel (the lease). */
export async function runExtensionSchedulerTick(
  now: Date = new Date(),
  owner: string = state.owner,
): Promise<Promise<unknown>[]> {
  if (state.ticking) return [];
  state.ticking = true;
  try {
    if (await instanceFrozen()) return [];
    // Every panel runs the clicks it receives, so each one keeps its own host.
    if (!(await reconcileHost())) return [];
    if (state.lastFireAt && minuteOf(state.lastFireAt) === minuteOf(now))
      return [];
    if (await schedulesPaused()) return [];
    if (!(await acquireLease(EXTENSION_SCHEDULER_LEASE, owner, now))) return [];
    const rows = await getDb()
      .select()
      .from(extensionInstallations)
      .where(eq(extensionInstallations.status, "active"));
    const fired = state.lastFireAt ? null : await firedIn(now);
    state.lastFireAt = now;
    const due = rows.flatMap((row) => {
      const m = row.manifest as Manifest;
      if (!m.worker || isPaused(row, now)) return [];
      return (m.schedules ?? [])
        .filter((s) => cronMatches(s.cron, now))
        .map((s) => ({ s, key: `${row.id}:${s.id}` }))
        .filter(({ key }) => !fired?.has(key) && !state.going.has(key))
        .map(({ s, key }) => {
          state.going.add(key);
          return runWorker(
            row.id,
            { group: "schedules", name: s.id },
            { trigger: "cron" },
          ).finally(() => state.going.delete(key));
        });
    });
    // The timer never awaits them: the host queues them, and the next tick must not wait.
    for (const run of due)
      run.catch((e) => console.error("[extensions] a schedule failed:", e));
    return due;
  } catch (e) {
    console.error("[extensions] scheduler tick failed:", e);
    return [];
  } finally {
    state.ticking = false;
  }
}

export function startExtensionScheduler(): void {
  if (state.started) return;
  state.started = true;
  state.timer = setInterval(() => void runExtensionSchedulerTick(), TICK_MS);
  state.timer.unref?.();
  void runExtensionSchedulerTick();
}

export async function stopExtensionScheduler(): Promise<void> {
  if (state.timer) clearInterval(state.timer);
  state.timer = null;
  state.started = false;
  stopHost();
  await releaseLease(EXTENSION_SCHEDULER_LEASE, state.owner);
}

/** Forgets the minute this panel last fired, as a second panel would. */
export function __forgetLastFire(): void {
  state.lastFireAt = null;
}
