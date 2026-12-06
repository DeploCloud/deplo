import "server-only";

import { eq } from "drizzle-orm";

import { getCurrentUser } from "../../auth/current-user";
import { getDb } from "../../db/client";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import { nowIso } from "../../ids";
import { requireActiveTeamId, requireInstanceAdmin } from "../../membership";
import { cache } from "../../request-cache";
import { recordActivity } from "../activity";
import {
  EXPERIMENTAL_FEATURES,
  type ExperimentalFeatureDef,
  type ExperimentalFeatureUsage,
} from "./catalog";

export interface ExperimentalFeature extends ExperimentalFeatureUsage {
  key: string;
  label: string;
  description: string;
  offConsequence: string;
}

export interface ExperimentalFeaturesState {
  enabled: boolean;
  features: ExperimentalFeature[];
}

const readSwitch = cache(async (): Promise<boolean> => {
  const [row] = await getDb()
    .select({ on: instanceSettings.experimentalFeaturesEnabled })
    .from(instanceSettings)
    .where(eq(instanceSettings.id, "default"))
    .limit(1);
  return row?.on ?? false;
});

/** Ungated: a feature's own gates read it for anyone signed in. */
export const experimentalFeaturesOn = (): Promise<boolean> => readSwitch();

export async function requireExperimentalFeature(
  key: string,
  catalog: readonly ExperimentalFeatureDef[] = EXPERIMENTAL_FEATURES,
): Promise<void> {
  if (await experimentalFeaturesOn()) return;
  const label = catalog.find((e) => e.key === key)?.label ?? key;
  throw new Error(
    `${label} is an experimental feature, and experimental features are off. An instance admin turns them on in Settings > Deplo.`,
  );
}

const NOT_USED: ExperimentalFeatureUsage = { usage: null, lockedOn: null };

export async function experimentalFeaturesState(
  catalog: readonly ExperimentalFeatureDef[] = EXPERIMENTAL_FEATURES,
): Promise<ExperimentalFeaturesState> {
  await requireInstanceAdmin();
  const features = await Promise.all(
    catalog.map(async ({ usage, ...meta }) => ({
      ...meta,
      ...(usage ? await usage() : NOT_USED),
    })),
  );
  return { enabled: await readSwitch(), features };
}

export async function setExperimentalFeatures(
  enabled: boolean,
  catalog: readonly ExperimentalFeatureDef[] = EXPERIMENTAL_FEATURES,
): Promise<ExperimentalFeaturesState> {
  const state = await experimentalFeaturesState(catalog);
  if (state.enabled === enabled) return state;
  const locked = enabled ? null : state.features.find((f) => f.lockedOn);
  if (locked?.lockedOn) throw new Error(locked.lockedOn);
  const now = nowIso();
  await getDb()
    .insert(instanceSettings)
    .values({
      id: "default",
      experimentalFeaturesEnabled: enabled,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: instanceSettings.id,
      set: { experimentalFeaturesEnabled: enabled, updatedAt: now },
    });
  const teamId = await requireActiveTeamId();
  const user = (await getCurrentUser())!;
  await recordActivity(
    "instance",
    enabled
      ? "Turned on experimental features"
      : "Turned off experimental features",
    user.name,
    null,
    teamId,
  );
  return { ...state, enabled };
}
