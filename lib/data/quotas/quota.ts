import "server-only";

import { eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import { teamQuotas } from "../../db/schema/control-plane/quotas";
import { requireInstanceAdmin, type PortHome } from "../../membership";
import { nowIso } from "../../ids";
import { activityText } from "../../i18n/activity-text";
import { translateError, userError } from "../../i18n/user-error";
import { recordActivity } from "../activity";
import { actorName } from "../../auth/current-user";
import { SETTINGS_ID } from "../instance-settings/settings-store";
import { checkedPayUrl, teamState } from "../team-lifecycle/suspension";
import { assertQuotaFits } from "./placement";
import { assertHostingProfile, isHostingProfile } from "../hosting/profile";
import { portsNeedAddress } from "../ip-pool/binding";

export const QUOTA_FIELDS = [
  "cpuMillis",
  "memoryMb",
  "pids",
  "diskGb",
  "bandwidthMbit",
  "maxApps",
  "maxDatabases",
  "backupGb",
] as const;

type QuotaField = (typeof QUOTA_FIELDS)[number];

/** What a team may use at most, values only; null is no limit. */
export type TeamQuota = Record<QuotaField, number | null> & {
  upgradeUrl: string | null;
};

export type QuotaInput = Partial<TeamQuota>;

// Parts of a plan: only a hosting Deplo has plans.
const HOSTING_FIELDS = [
  "pids",
  "bandwidthMbit",
  "backupGb",
  "upgradeUrl",
] as const;

const orNone = (q: TeamQuota): TeamQuota | null =>
  Object.values(q).some((v) => v !== null) ? q : null;

const RANGE: Record<QuotaField, [number, number]> = {
  cpuMillis: [10, 1_024_000],
  memoryMb: [64, 16_777_216],
  pids: [16, 4_194_304],
  diskGb: [1, 1_048_576],
  bandwidthMbit: [1, 1_000_000],
  maxApps: [0, 100_000],
  maxDatabases: [0, 100_000],
  backupGb: [1, 1_048_576],
};

// Errors speak the dialog's units: cores and GiB, not what is stored.
const SHOWN_AS: Partial<Record<QuotaField, number>> = {
  cpuMillis: 1000,
  memoryMb: 1024,
};

function cleanUpgradeUrl(raw: string | null | undefined): string | null {
  try {
    return checkedPayUrl(raw);
  } catch {
    throw userError("teams.quota.upgradeUrlInvalid");
  }
}

export function cleanTeamQuota(input: QuotaInput): TeamQuota {
  const out = { upgradeUrl: cleanUpgradeUrl(input.upgradeUrl) } as TeamQuota;
  for (const field of QUOTA_FIELDS) {
    const v = input[field] ?? null;
    const [min, max] = RANGE[field];
    if (v !== null && (!Number.isInteger(v) || v < min || v > max))
      throw userError("teams.quota.outOfRange", {
        field: (locale) => translateError(locale, `teams.quota.field.${field}`),
        min: min / (SHOWN_AS[field] ?? 1),
        max: max / (SHOWN_AS[field] ?? 1),
      });
    out[field] = v;
  }
  return out;
}

/** What a standard Deplo may still store of a plan is not shown there. */
export function quotaOfRow(
  row: typeof teamQuotas.$inferSelect,
  hosting: boolean,
): TeamQuota | null {
  const out = { upgradeUrl: row.upgradeUrl } as TeamQuota;
  for (const field of QUOTA_FIELDS) out[field] = row[field];
  if (!hosting) for (const field of HOSTING_FIELDS) out[field] = null;
  return orNone(out);
}

export async function readTeamQuota(teamId: string): Promise<TeamQuota | null> {
  const [row] = await getDb()
    .select()
    .from(teamQuotas)
    .where(eq(teamQuotas.teamId, teamId))
    .limit(1);
  return row ? quotaOfRow(row, await isHostingProfile()) : null;
}

/** The team may not publish there without an address of its own: the panel says why and links to the bigger plan. */
export async function dedicatedIpHint(
  teamId: string,
  mayPublish: boolean,
  on?: PortHome,
): Promise<{ upgradeUrl: string | null } | null> {
  if (mayPublish) return null;
  const needs = on
    ? await portsNeedAddress({ ...on, teamId })
    : await isHostingProfile();
  if (!needs) return null;
  return { upgradeUrl: (await readTeamQuota(teamId))?.upgradeUrl ?? null };
}

/** Staff: set a team's limits, or on a hosting Deplo its plan; null removes them. */
export async function setTeamQuota(
  teamId: string,
  input: QuotaInput | null,
): Promise<TeamQuota | null> {
  await requireInstanceAdmin();
  if (HOSTING_FIELDS.some((f) => input?.[f] != null))
    await assertHostingProfile();
  return writeTeamQuota(teamId, input, { actor: await actorName() });
}

/** Ungated, for the hosting engine too: the caller holds its own gate. */
export async function writeTeamQuota(
  teamId: string,
  input: QuotaInput | null,
  opts: { actor: string },
): Promise<TeamQuota | null> {
  const quota = input ? orNone(cleanTeamQuota(input)) : null;
  await teamState(teamId);
  if (quota) await assertQuotaFits(teamId, quota);
  const db = getDb();
  if (quota) {
    const row = { ...quota, updatedAt: nowIso() };
    await db
      .insert(teamQuotas)
      .values({ teamId, ...row })
      .onConflictDoUpdate({ target: teamQuotas.teamId, set: row });
  } else await db.delete(teamQuotas).where(eq(teamQuotas.teamId, teamId));
  await recordActivity(
    "instance",
    activityText(quota ? "teams.quotaSet" : "teams.quotaLifted"),
    opts.actor,
    null,
    teamId,
  );
  return quota;
}

const DEFAULT_CPU_OVERCOMMIT = 4;
const MAX_CPU_OVERCOMMIT = 32;

export async function quotaCpuOvercommit(): Promise<number> {
  const [row] = await getDb()
    .select({ ratio: instanceSettings.quotaCpuOvercommit })
    .from(instanceSettings)
    .where(eq(instanceSettings.id, SETTINGS_ID))
    .limit(1);
  return row?.ratio ?? DEFAULT_CPU_OVERCOMMIT;
}

/** Staff: how many times its cores a server may hand out as team CPU. */
export async function setQuotaCpuOvercommit(ratio: number): Promise<number> {
  await requireInstanceAdmin();
  await assertHostingProfile();
  return writeQuotaCpuOvercommit(ratio, { actor: await actorName() });
}

/** Ungated, for the hosting engine too: the caller holds its own gate. */
export async function writeQuotaCpuOvercommit(
  ratio: number,
  opts: { actor: string },
): Promise<number> {
  if (!Number.isFinite(ratio) || ratio < 1 || ratio > MAX_CPU_OVERCOMMIT)
    throw userError("teams.quota.overcommitRange", { max: MAX_CPU_OVERCOMMIT });
  const value = Math.round(ratio * 10) / 10;
  const now = nowIso();
  await getDb()
    .insert(instanceSettings)
    .values({ id: SETTINGS_ID, quotaCpuOvercommit: value, updatedAt: now })
    .onConflictDoUpdate({
      target: instanceSettings.id,
      set: { quotaCpuOvercommit: value, updatedAt: now },
    });
  await recordActivity(
    "instance",
    activityText("teams.cpuOvercommitSet", { ratio: value }),
    opts.actor,
  );
  return value;
}
