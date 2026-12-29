import "server-only";

import { eq } from "drizzle-orm";

import { actorName } from "../../auth/current-user";
import { getDb } from "../../db/client";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import { nowIso } from "../../ids";
import { requireActiveTeamId, requireInstanceAdmin } from "../../membership";
import { cache } from "../../request-cache";
import { userError } from "../../i18n/user-error";
import { recordActivity } from "../activity";
import {
  BETA_FEATURES,
  type BetaFeatureDef,
  type BetaFeatureKey,
  type BetaFeatureUsage,
} from "./catalog";
import { activityText } from "../../i18n/activity-text";

export interface BetaFeature {
  key: string;
  label: string;
  description: string;
  enabled: boolean;
  inUse: number;
  // Why it cannot be turned off right now, in the reader's language.
  lockedOn: string | null;
}

const readSwitches = cache(async () => {
  const [row] = await getDb()
    .select()
    .from(instanceSettings)
    .where(eq(instanceSettings.id, "default"))
    .limit(1);
  return row;
});

const isOn = async ({ column }: BetaFeatureDef): Promise<boolean> =>
  (await readSwitches())?.[column] ?? false;

/** Ungated: a feature's own gates read it for anyone signed in. */
export const betaFeatureOn = (key: BetaFeatureKey): Promise<boolean> =>
  isOn(BETA_FEATURES.find((f) => f.key === key)!);

export async function requireBetaFeature(key: BetaFeatureKey): Promise<void> {
  const def = BETA_FEATURES.find((f) => f.key === key)!;
  if (!(await isOn(def)))
    throw userError("instance.betaOff", { label: def.label });
}

const NOT_USED: BetaFeatureUsage = { inUse: 0, lockedOn: null };

async function read(def: BetaFeatureDef) {
  const { inUse, lockedOn } = (await def.usage?.()) ?? NOT_USED;
  const feature: BetaFeature = {
    key: def.key,
    label: def.label,
    description: def.description,
    enabled: await isOn(def),
    inUse,
    lockedOn: lockedOn?.localized ?? null,
  };
  return { feature, lockedOn };
}

export async function listBetaFeatures(
  catalog: readonly BetaFeatureDef[] = BETA_FEATURES,
): Promise<BetaFeature[]> {
  await requireInstanceAdmin();
  const all = await Promise.all(
    catalog.map(async (def) => {
      const { feature } = await read(def);
      return feature.enabled || !(await def.unavailable?.()) ? feature : null;
    }),
  );
  return all.filter((f) => f !== null);
}

export async function setBetaFeature(
  key: string,
  enabled: boolean,
  catalog: readonly BetaFeatureDef[] = BETA_FEATURES,
): Promise<BetaFeature> {
  await requireInstanceAdmin();
  const def = catalog.find((f) => f.key === key);
  if (!def) throw userError("instance.betaUnknown");
  const { feature, lockedOn } = await read(def);
  if (feature.enabled === enabled) return feature;
  if (!enabled && lockedOn) throw lockedOn;
  const unavailable = enabled && (await def.unavailable?.());
  if (unavailable) throw unavailable;
  const set = { [def.column]: enabled, updatedAt: nowIso() };
  await getDb()
    .insert(instanceSettings)
    .values({ id: "default", ...set })
    .onConflictDoUpdate({ target: instanceSettings.id, set });
  const teamId = await requireActiveTeamId();
  const actor = await actorName();
  await recordActivity(
    "instance",
    activityText(
      enabled ? "instance.betaFeatureOn" : "instance.betaFeatureOff",
      {
        label: def.label,
      },
    ),
    actor,
    null,
    teamId,
  );
  return { ...feature, enabled };
}
