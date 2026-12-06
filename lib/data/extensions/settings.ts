import "server-only";

import { eq } from "drizzle-orm";

import { getCurrentUser } from "../../auth/current-user";
import { getDb } from "../../db/client";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import { nowIso } from "../../ids";
import { requireActiveTeamId, requireInstanceAdmin } from "../../membership";
import { cache } from "../../request-cache";
import { recordActivity } from "../activity";
import { EXTENSIONS, type ExtensionDef, type ExtensionUsage } from "./catalog";

export interface ExtensionFeature extends ExtensionUsage {
  key: string;
  label: string;
  description: string;
  offConsequence: string;
}

export interface ExtensionsState {
  enabled: boolean;
  features: ExtensionFeature[];
}

const readSwitch = cache(async (): Promise<boolean> => {
  const [row] = await getDb()
    .select({ on: instanceSettings.extensionsEnabled })
    .from(instanceSettings)
    .where(eq(instanceSettings.id, "default"))
    .limit(1);
  return row?.on ?? false;
});

/** Ungated: a feature's own gates read it for anyone signed in. */
export const extensionsOn = (): Promise<boolean> => readSwitch();

export async function requireExtension(
  key: string,
  catalog: readonly ExtensionDef[] = EXTENSIONS,
): Promise<void> {
  if (await extensionsOn()) return;
  const label = catalog.find((e) => e.key === key)?.label ?? key;
  throw new Error(
    `${label} is an Extension, and Extensions are off. An instance admin turns them on in Settings > Deplo.`,
  );
}

const NOT_USED: ExtensionUsage = { usage: null, lockedOn: null };

export async function extensionsState(
  catalog: readonly ExtensionDef[] = EXTENSIONS,
): Promise<ExtensionsState> {
  await requireInstanceAdmin();
  const features = await Promise.all(
    catalog.map(async ({ usage, ...meta }) => ({
      ...meta,
      ...(usage ? await usage() : NOT_USED),
    })),
  );
  return { enabled: await readSwitch(), features };
}

export async function setExtensions(
  enabled: boolean,
  catalog: readonly ExtensionDef[] = EXTENSIONS,
): Promise<ExtensionsState> {
  const state = await extensionsState(catalog);
  if (state.enabled === enabled) return state;
  const locked = enabled ? null : state.features.find((f) => f.lockedOn);
  if (locked?.lockedOn) throw new Error(locked.lockedOn);
  const now = nowIso();
  await getDb()
    .insert(instanceSettings)
    .values({ id: "default", extensionsEnabled: enabled, updatedAt: now })
    .onConflictDoUpdate({
      target: instanceSettings.id,
      set: { extensionsEnabled: enabled, updatedAt: now },
    });
  const teamId = await requireActiveTeamId();
  const user = (await getCurrentUser())!;
  await recordActivity(
    "instance",
    enabled ? "Turned on Extensions" : "Turned off Extensions",
    user.name,
    null,
    teamId,
  );
  return { ...state, enabled };
}
