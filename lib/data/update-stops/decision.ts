import "server-only";

import {
  bareVersion,
  DEPLO_VERSION,
  REQUIRED_STOP,
  UPDATE_STOP,
  isNewer,
  versionTag,
} from "../../version";
import { instanceFrozen } from "../deplo-move/freeze";
import { thisStopsCondition, type StopCondition } from "./condition";
import type { DeploRead } from "../updates/deplo-github";
import { readReleaseDeclaration } from "./declaration";
import { passedStops, recordPassedStop, stopPassed } from "./passed";
import {
  userError,
  type ErrorKey,
  type ErrorParams,
} from "../../i18n/user-error";

/** The update stop between this instance and the newest release, when it has not passed it. */
export interface UpdateStopInfo {
  version: string;
  reason: string;
  // This instance runs the stop and its conditions do not hold yet: Update offers nothing.
  waiting: boolean;
}

interface UpdateRoute {
  next: string | null;
  stop: UpdateStopInfo | null;
  error?: string;
}

interface ThisRelease {
  version: string;
  updateStop: boolean;
  requiresStop: string | null;
  condition: () => Promise<StopCondition>;
}

const THIS_RELEASE: ThisRelease = {
  version: DEPLO_VERSION,
  updateStop: UPDATE_STOP,
  requiresStop: REQUIRED_STOP,
  condition: thisStopsCondition,
};

let thisRelease = THIS_RELEASE;

export function __setThisReleaseForTest(over: Partial<ThisRelease>): void {
  thisRelease = { ...THIS_RELEASE, ...over };
}

export function __resetThisReleaseForTest(): void {
  thisRelease = THIS_RELEASE;
}

// KEEP IN SYNC with the literal 8 in install.sh's `route_through_stops`.
const MAX_HOPS = 8;

// English here, read in the viewer's language by `UpdateStop.reason`.
const because = (
  key: Extract<ErrorKey, `instance.updateStop.${string}`>,
  params: ErrorParams,
): string => userError(key, { product: "Deplo", ...params }).message;

const failed = (error: string): UpdateRoute => ({
  next: null,
  stop: null,
  error,
});

/** Records this release as passed the first time its condition holds, once; the record is never cleared. */
export async function passThisStopIfMet(): Promise<string[]> {
  const passed = await passedStops();
  const r = thisRelease;
  if (!r.updateStop || stopPassed(r.version, passed)) return passed;
  if (!(await r.condition()).met || (await instanceFrozen())) return passed;
  await recordPassedStop(r.version);
  return [...passed, r.version];
}

/** This release while it is an update stop not passed yet, before any release requires it too. */
export async function thisStopWaiting(
  passed: readonly string[],
  goal?: string,
): Promise<UpdateStopInfo | null> {
  const r = thisRelease;
  if (!r.updateStop || stopPassed(r.version, passed)) return null;
  const here = versionTag(r.version);
  return {
    version: here,
    waiting: true,
    // KEEP IN SYNC with the "becomes available" warning in install.sh's `route_through_stops`.
    reason: goal
      ? because("instance.updateStop.goalWaits", { goal, here })
      : because("instance.updateStop.nextWaits", { here }),
  };
}

/** What Update installs on the way to `newest`: the newest itself, or the oldest stop it has to come after. */
export async function decideUpdate(
  newest: string,
  passed: readonly string[],
  published: (version: string) => Promise<boolean | { error: string }>,
  read?: DeploRead,
): Promise<UpdateRoute> {
  const goal = versionTag(newest);
  // A release named as a stop that does not declare itself one could never record a pass.
  const notAStop = (stop: string) =>
    failed(
      because("instance.updateStop.notAStop", { goal, stop: versionTag(stop) }),
    );
  let target = bareVersion(newest);
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const declared = await readReleaseDeclaration(target, read);
    if (!declared)
      return failed(
        because("instance.updateStop.unchecked", {
          version: versionTag(target),
        }),
      );
    if (hop > 0 && !declared.updateStop) return notAStop(target);
    const stop = declared.requiresStop;
    if (!stop || stopPassed(stop, passed)) {
      if (versionTag(target) === goal) return { next: goal, stop: null };
      return {
        next: versionTag(target),
        stop: {
          version: versionTag(target),
          waiting: false,
          // KEEP IN SYNC with the routed warning in install.sh's `route_through_stops`.
          reason: because("instance.updateStop.stopFirst", {
            goal,
            stop: versionTag(target),
          }),
        },
      };
    }
    if (!isNewer(target, stop)) break;
    if (!isNewer(stop, thisRelease.version)) {
      if (thisRelease.updateStop)
        return { next: null, stop: await thisStopWaiting(passed, goal) };
      if (!isNewer(thisRelease.version, stop)) return notAStop(stop);
      return {
        next: null,
        stop: {
          version: versionTag(stop),
          waiting: false,
          // KEEP IN SYNC with the "skipped" warning in install.sh's `route_through_stops`.
          reason: because("instance.updateStop.skipped", {
            goal,
            stop: versionTag(stop),
          }),
        },
      };
    }
    const there = await published(stop);
    if (there !== true)
      return failed(
        there === false
          ? because("instance.updateStop.unpublished", {
              goal,
              stop: versionTag(stop),
            })
          : there.error,
      );
    target = stop;
  }
  return failed(because("instance.updateStop.noPath", { goal }));
}
