import "server-only";

import { and, asc, eq, gt, isNull, notExists } from "drizzle-orm";

import { currentSlot } from "../auto-updates/window";
import { sweepStoreCopies } from "../data/app-store/copy";
import { recoverStoreUpdates, startUpdate } from "../data/app-store/engine";
import { nextAutomaticHop, releasesAbove } from "../data/app-store/hops";
import { instanceFrozen } from "../data/deplo-move/freeze";
import { schedulesPaused } from "../data/deplo-move/schedules";
import { isSuspended } from "../data/team-lifecycle/bounds";
import {
  autoUpdateTimezone,
  readAutoUpdateSettings,
} from "../data/updates/auto";
import { getDb } from "../db/client";
import {
  appStoreInstalls,
  appStoreUpdates,
} from "../db/schema/control-plane/app-store";
import { apps } from "../db/schema/control-plane/apps";
import { deploUpdateLog } from "../db/schema/control-plane/instance";
import {
  acquireLease,
  APP_STORE_LEASE,
  leaseOwner,
  releaseLease,
  shuttingDown,
} from "../scheduler/lease";

const MINUTE_MS = 60_000;
const TICK_MINUTES = 5;
// One try a night: an App that could not be updated is not stopped again every five minutes.
const NIGHT_MS = 12 * 60 * MINUTE_MS;

interface SchedulerState {
  started: boolean;
  owner: string;
  ticking: boolean;
}
const STATE_KEY = Symbol.for("deplo.app-store.scheduler");
const g = globalThis as unknown as { [STATE_KEY]?: SchedulerState };
const state: SchedulerState = (g[STATE_KEY] ??= {
  started: false,
  owner: leaseOwner(),
  ticking: false,
});

/** Takes back the updates a restart of Deplo cut, paused schedules or not: their Apps are down. */
export async function recoverCutUpdates(): Promise<void> {
  try {
    if (!(await instanceFrozen())) await recoverStoreUpdates();
  } catch (e) {
    console.error("[deplo] cut App Store updates could not be taken back:", e);
  }
}

/** The Apps Deplo may update tonight; what each one needs next is read from the App Store later. */
function candidates(now: Date) {
  const db = getDb();
  return db
    .select({
      appId: apps.id,
      teamId: apps.teamId,
      name: apps.name,
      install: appStoreInstalls,
    })
    .from(appStoreInstalls)
    .innerJoin(apps, eq(apps.id, appStoreInstalls.appId))
    .where(
      and(
        eq(appStoreInstalls.autoUpdate, true),
        eq(apps.status, "active"),
        isNull(apps.deletingAt),
        notExists(
          db
            .select({ id: appStoreUpdates.id })
            .from(appStoreUpdates)
            .where(
              and(
                eq(appStoreUpdates.appId, apps.id),
                eq(appStoreUpdates.automatic, true),
                gt(
                  appStoreUpdates.startedAt,
                  new Date(now.getTime() - NIGHT_MS).toISOString(),
                ),
              ),
            ),
        ),
      ),
    )
    .orderBy(asc(appStoreInstalls.createdAt));
}

/** Deplo is being moved, or is about to restart on its own update. */
async function deploStops(): Promise<boolean> {
  if ((await instanceFrozen()) || (await schedulesPaused())) return true;
  const [updating] = await getDb()
    .select({ id: deploUpdateLog.id })
    .from(deploUpdateLog)
    .where(eq(deploUpdateLog.outcome, "running"))
    .limit(1);
  return Boolean(updating);
}

/** Updates one App after the other for as long as the night lasts, in the hours Deplo updates itself in. */
export async function runAppStoreTick(
  clock: () => Date = () => new Date(),
): Promise<void> {
  if (await deploStops()) return;
  if (state.ticking) return;
  state.ticking = true;
  try {
    const mine = () => acquireLease(APP_STORE_LEASE, state.owner, clock());
    if (!(await mine())) return;
    await sweepStoreCopies(clock());
    const { hour, timezone } = await readAutoUpdateSettings();
    const { zone } = await autoUpdateTimezone(timezone);
    const goOn = async () =>
      !shuttingDown() &&
      currentSlot(clock(), hour, zone) !== null &&
      (await mine()) &&
      !(await deploStops());
    for (const { appId, teamId, name, install } of await candidates(clock())) {
      if (!(await goOn())) return;
      try {
        if (await isSuspended(teamId, appId)) continue;
        const above = await releasesAbove(install);
        if (!nextAutomaticHop(above, install.heldRelease, clock().getTime()))
          continue;
        const { done } = await startUpdate(appId, {
          automatic: true,
          actor: "Deplo",
          userId: null,
          goOn,
        });
        await done;
      } catch (e) {
        console.warn(`[deplo] ${name} was not updated tonight:`, e);
      }
    }
  } catch (e) {
    console.error("[deplo] App Store updates tick failed:", e);
  } finally {
    state.ticking = false;
  }
}

export function startAppStoreScheduler(): void {
  if (state.started) return;
  state.started = true;
  let minute = 0;
  setInterval(() => {
    void recoverCutUpdates();
    if (++minute % TICK_MINUTES === 0) void runAppStoreTick();
  }, MINUTE_MS).unref?.();
  void recoverCutUpdates();
}

export async function releaseAppStoreLease(): Promise<void> {
  await releaseLease(APP_STORE_LEASE, state.owner);
}
