import "server-only";

import { hostname } from "node:os";
import { randomBytes } from "node:crypto";

import { gte } from "drizzle-orm";

import { getDb } from "../db/client";
import { dockerCleanupRuns } from "../db/schema/control-plane/docker-cleanup";
import { cronMatches } from "../backups/cron";
import {
  acquireLease,
  releaseLease,
  DOCKER_CLEANUP_LEASE,
} from "../scheduler/lease";
import { listAllServers } from "../data/servers/roster";
import { serversWithDeploySweepInFlight } from "../data/docker-cleanup/deploy-sweep";
import { CLEANUP_POLICY } from "../data/docker-cleanup/policy";
import {
  listServersWithCleanupRunning,
  reconcileInFlightCleanupRuns,
} from "../data/docker-cleanup/run-history";
import { runScheduledCleanup } from "../data/docker-cleanup/sweep";
import { instanceFrozen } from "../data/deplo-move/freeze";

const TICK_MS = 60_000;

const CATCHUP_AFTER_MS = 25 * 60 * 60_000;

// A disk this full is swept before the nightly run, at most once an hour, and keeps fewer rollbacks.
export const DISK_PRESSURE_PCT = 85;
const DISK_PRESSURE_EVERY_MS = 60 * 60_000;
const DISK_READING_FRESH_MS = 2 * 60_000;

function makeOwner(): string {
  return `${hostname()}:${process.pid}:${randomBytes(4).toString("hex")}`;
}

interface SchedulerState {
  started: boolean;
  timer: ReturnType<typeof setInterval> | null;
  owner: string;
  lastFired: Map<string, string>;
  ticking: boolean;
  disk: Map<string, { pct: number; at: number }>;
}

const STATE_KEY = Symbol.for("deplo.cleanup.scheduler");
const g = globalThis as unknown as { [STATE_KEY]?: SchedulerState };
const state: SchedulerState = (g[STATE_KEY] ??= {
  started: false,
  timer: null,
  owner: makeOwner(),
  lastFired: new Map(),
  ticking: false,
  disk: new Map(),
});
state.disk ??= new Map();

/** The latest disk reading of a server, fed by the metrics stream. */
export function noteDiskPressure(
  serverId: string,
  pct: number,
  at = Date.now(),
): void {
  state.disk.set(serverId, { pct, at });
}

function underDiskPressure(serverId: string, now: Date): boolean {
  const d = state.disk.get(serverId);
  return (
    !!d &&
    now.getTime() - d.at < DISK_READING_FRESH_MS &&
    d.pct >= DISK_PRESSURE_PCT
  );
}

function minuteKey(at: Date): string {
  return at.toISOString().slice(0, 16);
}

async function listServersSweptSince(cutoff: Date): Promise<Set<string>> {
  const rows = await getDb()
    .select({ serverId: dockerCleanupRuns.serverId })
    .from(dockerCleanupRuns)
    .where(gte(dockerCleanupRuns.startedAt, cutoff.toISOString()));
  return new Set(
    rows.map((r) => r.serverId).filter((id): id is string => id !== null),
  );
}

export async function runCleanupSchedulerTick(
  now: Date = new Date(),
): Promise<void> {
  if (await instanceFrozen()) return;
  if (state.ticking) return;
  state.ticking = true;
  try {
    const held = await acquireLease(DOCKER_CLEANUP_LEASE, state.owner, now);
    if (!held) return;
    // A run orphaned by a crash would otherwise hold its server until the next boot.
    await reconcileInFlightCleanupRuns(now);

    const key = minuteKey(now);
    const onTime = cronMatches(CLEANUP_POLICY.schedule, now);
    const [servers, running, sweptRecently, sweptLastHour] = await Promise.all([
      listAllServers(),
      listServersWithCleanupRunning(),
      listServersSweptSince(new Date(now.getTime() - CATCHUP_AFTER_MS)),
      listServersSweptSince(new Date(now.getTime() - DISK_PRESSURE_EVERY_MS)),
    ]);
    const inFlight = new Set([...running, ...serversWithDeploySweepInFlight()]);

    const due = servers.filter((s) => {
      if (s.importOnly) return false;
      if (inFlight.has(s.id)) return false;
      if (state.lastFired.get(s.id) === key) return false;
      if (onTime || !sweptRecently.has(s.id)) return true;
      return underDiskPressure(s.id, now) && !sweptLastHour.has(s.id);
    });

    for (const s of due) {
      if (!(await acquireLease(DOCKER_CLEANUP_LEASE, state.owner))) break;
      state.lastFired.set(s.id, key);
      try {
        await runScheduledCleanup(s.id, s.name, underDiskPressure(s.id, now));
      } catch (e) {
        console.warn(
          `[cleanup] scheduled cleanup on ${s.name} errored: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }

    for (const [id, k] of state.lastFired) {
      if (k !== key) state.lastFired.delete(id);
    }
  } finally {
    state.ticking = false;
  }
}

export function startDockerCleanupScheduler(): void {
  if (state.started) return;
  state.started = true;
  const timer = setInterval(() => {
    void runCleanupSchedulerTick();
  }, TICK_MS);
  if (typeof timer.unref === "function") timer.unref();
  state.timer = timer;
  void runCleanupSchedulerTick();
  console.log("[deplo] docker cleanup scheduler started");
}

export async function releaseDockerCleanupLease(): Promise<void> {
  await releaseLease(DOCKER_CLEANUP_LEASE, state.owner);
}

export async function __stopDockerCleanupScheduler(): Promise<void> {
  if (state.timer) clearInterval(state.timer);
  state.timer = null;
  state.started = false;
  state.ticking = false;
  state.lastFired.clear();
  state.disk.clear();
  await releaseLease(DOCKER_CLEANUP_LEASE, state.owner);
}
