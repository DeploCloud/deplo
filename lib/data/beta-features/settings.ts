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
  type BetaFeatureUsage,
} from "./catalog";
import { activityText } from "../../i18n/activity-text";

export interface BetaFeature extends BetaFeatureUsage {
  key: string;
  label: string;
  description: string;
  offConsequence: string;
}

export interface BetaFeaturesState {
  enabled: boolean;
  features: BetaFeature[];
}

const readSwitch = cache(async (): Promise<boolean> => {
  const [row] = await getDb()
    .select({ on: instanceSettings.betaFeaturesEnabled })
    .from(instanceSettings)
    .where(eq(instanceSettings.id, "default"))
    .limit(1);
  return row?.on ?? false;
});

/** Ungated: a feature's own gates read it for anyone signed in. */
export const betaFeaturesOn = (): Promise<boolean> => readSwitch();

export async function requireBetaFeature(
  key: string,
  catalog: readonly BetaFeatureDef[] = BETA_FEATURES,
): Promise<void> {
  if (await betaFeaturesOn()) return;
  const label = catalog.find((e) => e.key === key)?.label ?? key;
  throw userError("instance.betaOff", { label });
}

const NOT_USED: BetaFeatureUsage = { usage: null, lockedOn: null };

export async function betaFeaturesState(
  catalog: readonly BetaFeatureDef[] = BETA_FEATURES,
): Promise<BetaFeaturesState> {
  await requireInstanceAdmin();
  const features = await Promise.all(
    catalog.map(async ({ usage, ...meta }) => ({
      ...meta,
      ...(usage ? await usage() : NOT_USED),
    })),
  );
  return { enabled: await readSwitch(), features };
}

export async function setBetaFeatures(
  enabled: boolean,
  catalog: readonly BetaFeatureDef[] = BETA_FEATURES,
): Promise<BetaFeaturesState> {
  const state = await betaFeaturesState(catalog);
  if (state.enabled === enabled) return state;
  const locked = enabled ? null : state.features.find((f) => f.lockedOn);
  if (locked?.lockedOn) throw new Error(locked.lockedOn);
  const now = nowIso();
  await getDb()
    .insert(instanceSettings)
    .values({
      id: "default",
      betaFeaturesEnabled: enabled,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: instanceSettings.id,
      set: { betaFeaturesEnabled: enabled, updatedAt: now },
    });
  const teamId = await requireActiveTeamId();
  const actor = await actorName();
  await recordActivity(
    "instance",
    activityText(enabled ? "instance.betaOn" : "instance.betaOff"),
    actor,
    null,
    teamId,
  );
  return { ...state, enabled };
}
