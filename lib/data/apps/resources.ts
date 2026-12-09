import "server-only";

import { getCurrentUser } from "../../auth/current-user";
import { nowIso } from "../../ids";
import { requireMountHostVolumes } from "../../membership";
import { resourceLimitsToRow } from "../app-graph-rows/resource-limits";
import { requireAppCapability } from "../node-access";
import { recordActivity } from "../activity";
import { activityText } from "../../i18n/activity-text";
import { updateAppOwned } from "./settings";
import type { ResourceLimits } from "../../types/container";
import type { Locale } from "../../i18n/locales";
import { translateError, userError } from "../../i18n/user-error";

export type ResourceLimitsInput = {
  [K in keyof ResourceLimits]?: ResourceLimits[K] | null;
};

const MEM_MB_MAX = 1_048_576;
const CPU_MILLI_MAX = 512_000;
const PIDS_MAX = 4_194_304;
const CPU_SHARES_MIN = 2;
const CPU_SHARES_MAX = 262_144;

function intLimit(
  v: number | null | undefined,
  field: Exclude<keyof ResourceLimits, "cpuset">,
  min: number,
  max: number,
): number | null {
  if (v == null) return null;
  const label = (locale: Locale) =>
    translateError(locale, `apps.resources.labels.${field}`);
  if (typeof v !== "number" || !Number.isFinite(v) || !Number.isInteger(v)) {
    throw userError("apps.resources.wholeNumber", { label });
  }
  if (v < min) throw userError("apps.resources.atLeast", { label, min });
  if (v > max) throw userError("apps.resources.atMost", { label, max });
  return v;
}

function cleanCpuset(v: string | null | undefined): string | null {
  if (v == null) return null;
  const s = v.trim();
  if (!s) return null;
  if (!/^\d+([-,]\d+)*$/.test(s)) {
    throw userError("apps.resources.cpuset");
  }
  return s;
}

export function cleanResourceLimits(
  input: ResourceLimitsInput,
): ResourceLimits {
  const memoryMb = intLimit(input.memoryMb, "memoryMb", 6, MEM_MB_MAX);
  const memoryReservationMb = intLimit(
    input.memoryReservationMb,
    "memoryReservationMb",
    6,
    MEM_MB_MAX,
  );
  const swapMb = intLimit(input.swapMb, "swapMb", 6, MEM_MB_MAX * 2);
  const cpuMilli = intLimit(input.cpuMilli, "cpuMilli", 10, CPU_MILLI_MAX);
  const cpuShares = intLimit(
    input.cpuShares,
    "cpuShares",
    CPU_SHARES_MIN,
    CPU_SHARES_MAX,
  );
  const cpuset = cleanCpuset(input.cpuset);
  const pidsLimit = intLimit(input.pidsLimit, "pidsLimit", 1, PIDS_MAX);
  const shmSizeMb = intLimit(input.shmSizeMb, "shmSizeMb", 1, MEM_MB_MAX);
  const storageGb = intLimit(input.storageGb, "storageGb", 1, 65_536);
  const nofile = intLimit(input.nofile, "nofile", 1, 1_073_741_816);
  const nproc = intLimit(input.nproc, "nproc", 1, PIDS_MAX);
  const oomScoreAdj = intLimit(input.oomScoreAdj, "oomScoreAdj", -1000, 1000);

  if (
    memoryReservationMb != null &&
    memoryMb != null &&
    memoryReservationMb > memoryMb
  ) {
    throw userError("apps.resources.reservationOverLimit");
  }
  if (swapMb != null) {
    if (memoryMb == null) {
      throw userError("apps.resources.swapNeedsMemory");
    }
    if (swapMb < memoryMb) {
      throw userError("apps.resources.swapBelowMemory");
    }
  }

  return {
    memoryMb,
    memoryReservationMb,
    swapMb,
    cpuMilli,
    cpuShares,
    cpuset,
    pidsLimit,
    shmSizeMb,
    storageGb,
    nofile,
    nproc,
    oomScoreAdj,
  };
}

export async function updateAppResources(
  id: string,
  input: ResourceLimitsInput,
): Promise<void> {
  const { membership } = await requireAppCapability(id, "configure_apps");
  const user = (await getCurrentUser())!;
  const cleaned = cleanResourceLimits(input);

  // A negative oom_score_adj spares THIS container and kills its neighbours, so it takes the host grant.
  if (cleaned.oomScoreAdj != null && cleaned.oomScoreAdj < 0) {
    await requireMountHostVolumes();
  }
  await updateAppOwned(id, membership.teamId, {
    ...resourceLimitsToRow(cleaned),
    pendingChangesAt: nowIso(),
    updatedAt: nowIso(),
  });
  await recordActivity("app", activityText("apps.resources"), user.name, id);
}
