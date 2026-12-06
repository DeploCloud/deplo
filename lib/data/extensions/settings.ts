import "server-only";

import { getCurrentUser } from "../../auth/current-user";
import { getDb } from "../../db/client";
import { instanceExtensions } from "../../db/schema/control-plane/instance";
import { nowIso } from "../../ids";
import { requireActiveTeamId, requireInstanceAdmin } from "../../membership";
import { cache } from "../../request-cache";
import { recordActivity } from "../activity";
import { EXTENSIONS, type ExtensionDef, type ExtensionUsage } from "./catalog";

export interface ExtensionState extends ExtensionUsage {
  key: string;
  label: string;
  description: string;
  offConsequence: string;
  enabled: boolean;
}

const readSwitches = cache(async (): Promise<Map<string, boolean>> => {
  const rows = await getDb().select().from(instanceExtensions);
  return new Map(rows.map((r) => [r.key, r.enabled]));
});

/** Ungated: menus and the feature's own gates read it for anyone signed in. */
export async function extensionOn(key: string): Promise<boolean> {
  return (await readSwitches()).get(key) ?? false;
}

export async function requireExtension(
  key: string,
  catalog: readonly ExtensionDef[] = EXTENSIONS,
): Promise<void> {
  if (await extensionOn(key)) return;
  const label = catalog.find((e) => e.key === key)?.label ?? key;
  throw new Error(
    `${label} is an Extension that is off. An instance admin turns it on in Settings > Deplo.`,
  );
}

const NOT_USED: ExtensionUsage = { usage: null, lockedOn: null };

async function stateOf(
  def: ExtensionDef,
  enabled: boolean,
): Promise<ExtensionState> {
  const { usage, ...meta } = def;
  return { ...meta, enabled, ...(usage ? await usage() : NOT_USED) };
}

export async function listExtensions(
  catalog: readonly ExtensionDef[] = EXTENSIONS,
): Promise<ExtensionState[]> {
  await requireInstanceAdmin();
  const on = await readSwitches();
  return Promise.all(catalog.map((d) => stateOf(d, on.get(d.key) ?? false)));
}

export async function setExtension(
  key: string,
  enabled: boolean,
  catalog: readonly ExtensionDef[] = EXTENSIONS,
): Promise<ExtensionState> {
  await requireInstanceAdmin();
  const def = catalog.find((e) => e.key === key);
  if (!def) throw new Error(`There is no Extension called "${key}".`);
  const was = await extensionOn(key);
  const state = await stateOf(def, enabled);
  if (was === enabled) return state;
  if (!enabled && state.lockedOn) throw new Error(state.lockedOn);
  const now = nowIso();
  await getDb()
    .insert(instanceExtensions)
    .values({ key, enabled, updatedAt: now })
    .onConflictDoUpdate({
      target: instanceExtensions.key,
      set: { enabled, updatedAt: now },
    });
  const teamId = await requireActiveTeamId();
  const user = (await getCurrentUser())!;
  await recordActivity(
    "instance",
    `Turned ${enabled ? "on" : "off"} the ${def.label} Extension`,
    user.name,
    null,
    teamId,
  );
  return state;
}
