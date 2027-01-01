import "server-only";

import { and, eq, inArray, or } from "drizzle-orm";

import {
  acquireLease,
  leaseOwner,
  AUTO_UPDATE_LEASE,
  releaseLease,
} from "../scheduler/lease";
import { getDb } from "../db/client";
import { appStoreUpdates } from "../db/schema/control-plane/app-store";
import { backupRuns } from "../db/schema/control-plane/backups";
import { deploMoves } from "../db/schema/control-plane/deplo-move";
import { deployments } from "../db/schema/control-plane/deployments";
import { dockerCleanupRuns } from "../db/schema/control-plane/docker-cleanup";
import { migrationRuns } from "../db/schema/control-plane/migration";
import {
  autoUpdatePlan,
  autoUpdatesForcedOff,
  autoUpdateTimezone,
  readAutoUpdateSettings,
} from "../data/updates/auto";
import { PRERELEASE_READ } from "../data/updates/deplo-github";
import { developerMode } from "../data/developer-mode/settings";
import { instanceFrozen } from "../data/deplo-move/freeze";
import { schedulesPaused } from "../data/deplo-move/schedules";
import { isHostingProfile } from "../data/hosting/profile";
import { hasPendingLockLike } from "../data/keyed-mutex";
import {
  logUpdateEvent,
  markAnnounced,
  settleUnfinishedUpdates,
  unannouncedAutomatic,
  type UpdateLogEntry,
} from "../data/updates/log";
import {
  BACKGROUND_READ,
  getUpdateInfo,
  startDeploUpdate,
} from "../data/updates";
import { reconcileProfileExtension } from "../extensions/preinstall";
import { dispatchToTeams } from "../notify/dispatch";
import { localized } from "../notify/text";
import { teamsForInstanceAlerts } from "../notify/server-teams";
import { decideAutoUpdate, type AutoUpdateStep } from "./decide";
import { currentSlot } from "./window";
import { localizeErrorText } from "../i18n/error-match";
import { userError, type ErrorKey } from "../i18n/user-error";

const MINUTE_MS = 60_000;
const TICK_MINUTES = 5;
const FIRST_TICK_MS = 2 * 60_000;

interface SchedulerState {
  started: boolean;
  owner: string;
  ticking: boolean;
  /** The slot of the night the hosting extension was last looked for a newer version in. */
  extensionSlot: number;
}

const STATE_KEY = Symbol.for("deplo.auto-updates.scheduler");
const g = globalThis as unknown as { [STATE_KEY]?: SchedulerState };
const state: SchedulerState = (g[STATE_KEY] ??= {
  started: false,
  owner: leaseOwner(),
  ticking: false,
  extensionSlot: 0,
});

const busy = (key: Extract<ErrorKey, `instance.busy.${string}`>): string =>
  userError(key, { product: "Deplo" }).message;

/** Work a restart of Deplo would break, named for the log. Queued deploys survive a restart. */
export async function workInProgress(): Promise<string | null> {
  // Neither has a row that says so: cut short, both leave the data wiped or stopped halfway.
  if (hasPendingLockLike(/^restore:/)) return busy("instance.busy.restore");
  if (hasPendingLockLike(/^db_/)) return busy("instance.busy.database");
  if (hasPendingLockLike(/^app-lifecycle:/)) return busy("instance.busy.app");
  const db = getDb();
  const probes: [string, () => Promise<unknown[]>][] = [
    [
      busy("instance.busy.deploy"),
      () =>
        db
          .select({ id: deployments.id })
          .from(deployments)
          .where(eq(deployments.status, "building"))
          .limit(1),
    ],
    [
      busy("instance.busy.backup"),
      () =>
        db
          .select({ id: backupRuns.id })
          .from(backupRuns)
          .where(eq(backupRuns.status, "running"))
          .limit(1),
    ],
    [
      busy("instance.busy.appUpdate"),
      () =>
        db
          .select({ id: appStoreUpdates.id })
          .from(appStoreUpdates)
          .where(eq(appStoreUpdates.status, "running"))
          .limit(1),
    ],
    [
      busy("instance.busy.cleanup"),
      () =>
        db
          .select({ id: dockerCleanupRuns.id })
          .from(dockerCleanupRuns)
          .where(eq(dockerCleanupRuns.status, "running"))
          .limit(1),
    ],
    [
      busy("instance.busy.migration"),
      () =>
        db
          .select({ id: migrationRuns.id })
          .from(migrationRuns)
          .where(eq(migrationRuns.status, "running"))
          .limit(1),
    ],
    [
      busy("instance.busy.move"),
      () =>
        db
          .select({ id: deploMoves.id })
          .from(deploMoves)
          .where(
            or(
              and(
                eq(deploMoves.side, "source"),
                inArray(deploMoves.state, ["bound", "copying"]),
              ),
              and(
                eq(deploMoves.side, "target"),
                inArray(deploMoves.state, [
                  "connected",
                  "copying",
                  "deploying",
                ]),
              ),
            ),
          )
          .limit(1),
    ],
  ];
  for (const [reason, probe] of probes)
    if ((await probe()).length > 0) return reason;
  return null;
}

function announcement(e: UpdateLogEntry) {
  const path = "/settings/platform?tab=updates&view=log";
  if (e.outcome === "updated")
    return {
      key: "deplo_auto_updated" as const,
      ...localized((t) => ({
        title: t("updates.updated.title", {
          product: "Deplo",
          version: e.toVersion,
        }),
        body: t("updates.updated.body", { previous: e.fromVersion }),
      })),
      path,
    };
  if (e.outcome === "held")
    return {
      key: "deplo_auto_update_stopped" as const,
      ...localized((t, locale) => ({
        title: t("updates.held.title", {
          product: "Deplo",
          version: e.toVersion,
        }),
        body: e.reason
          ? localizeErrorText(locale, e.reason)
          : t("updates.held.body"),
      })),
      path: "/settings/platform?tab=updates",
    };
  return {
    key: "deplo_auto_update_stopped" as const,
    ...localized((t, locale) => ({
      title: t("updates.didNotTake.title", { version: e.toVersion }),
      body: t("updates.didNotTake.body", {
        reason: e.reason
          ? localizeErrorText(locale, e.reason)
          : t("updates.didNotTake.reason"),
        product: "Deplo",
      }),
    })),
    path,
  };
}

async function announceAutomaticUpdates(): Promise<void> {
  const pending = await unannouncedAutomatic();
  if (pending.length === 0) return;
  const teams = await teamsForInstanceAlerts();
  for (const e of pending) {
    await dispatchToTeams(teams, announcement(e));
    await markAnnounced(e.id);
  }
}

// Its releases are its own: one that is missing is fetched at every tick, a newer one in the night Deplo updates in.
async function tendHostingExtension(now: Date): Promise<void> {
  if (!(await isHostingProfile())) return;
  const s = await readAutoUpdateSettings();
  const postponed =
    s.postponedUntil !== null && Date.parse(s.postponedUntil) > now.getTime();
  const slot =
    s.enabled && !autoUpdatesForcedOff() && !postponed
      ? currentSlot(now, s.hour, (await autoUpdateTimezone(s.timezone)).zone)
      : null;
  const newest = !!slot && slot.start.getTime() !== state.extensionSlot;
  await reconcileProfileExtension(
    newest ? { newest, prereleases: s.prerelease } : {},
  );
  if (newest) state.extensionSlot = slot.start.getTime();
}

// https://deplo.build/docs/operations/update#automatic-updates
export async function runAutoUpdateTick(
  now: Date = new Date(),
): Promise<AutoUpdateStep | null> {
  if (await instanceFrozen()) return null;
  if (await schedulesPaused()) return null;
  if (state.ticking) return null;
  state.ticking = true;
  try {
    if (!(await acquireLease(AUTO_UPDATE_LEASE, state.owner, now))) return null;
    await settleUnfinishedUpdates(now.getTime());
    await announceAutomaticUpdates();
    await tendHostingExtension(now);

    const { prerelease } = await readAutoUpdateSettings();
    const plan = await autoUpdatePlan(
      await getUpdateInfo(prerelease ? PRERELEASE_READ : BACKGROUND_READ),
    );
    const { settings, info, target } = plan;
    const inSlot =
      plan.asap || currentSlot(now, settings.hour, plan.timezone) !== null;
    const step = decideAutoUpdate({
      now,
      hour: settings.hour,
      timezone: plan.timezone,
      active: settings.enabled && plan.blockedBy === null,
      asap: plan.asap,
      postponedUntil: settings.postponedUntil,
      next: target.version,
      nextPublishedAt: info.nextPublishedAt,
      securityFix: info.securityFix !== null,
      manualUpdate: target.manualUpdate,
      log: plan.log,
      busy: inSlot ? await workInProgress() : null,
    });
    const at = now.toISOString();
    if (step.kind === "skip" || step.kind === "hold")
      await logUpdateEvent({
        outcome: step.kind === "skip" ? "skipped" : "held",
        to: step.version,
        trigger: "automatic",
        actor: null,
        reason: step.reason,
        at,
      });
    if (step.kind === "hold") await announceAutomaticUpdates();
    if (step.kind === "install")
      await startDeploUpdate({
        trigger: "automatic",
        actor: null,
        commit: target.commit,
      }).catch(async (e) => {
        console.error("[deplo] automatic update could not start:", e);
        await announceAutomaticUpdates();
      });
    return step;
  } catch (e) {
    console.error("[deplo] automatic updates tick failed:", e);
    return null;
  } finally {
    state.ticking = false;
  }
}

/** Every five minutes, or every one while developer mode's commits install themselves. */
export async function tickDue(minute: number): Promise<boolean> {
  if (minute % TICK_MINUTES === 0) return true;
  const [mode, settings] = await Promise.all([
    developerMode(),
    readAutoUpdateSettings(),
  ]);
  return mode.enabled && settings.enabled && settings.prerelease;
}

export function startAutoUpdateScheduler(): void {
  if (state.started) return;
  state.started = true;
  let minute = 0;
  const timer = setInterval(() => {
    void tickDue(++minute)
      .catch(() => false)
      .then((due) => (due ? runAutoUpdateTick() : null));
  }, MINUTE_MS);
  timer.unref?.();
  setTimeout(() => void runAutoUpdateTick(), FIRST_TICK_MS).unref?.();
}

export async function releaseAutoUpdateLease(): Promise<void> {
  await releaseLease(AUTO_UPDATE_LEASE, state.owner);
}
