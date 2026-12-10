import "server-only";

import { getDb } from "../../db/client";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import { getCurrentUser } from "../../auth/current-user";
import { nowIso } from "../../ids";
import { requireActiveTeamId, requireInstanceAdmin } from "../../membership";
import { isValidPreviewBaseDomain } from "../../deploy/domains";
import { WILDCARD_SUFFIXES } from "../../wildcard-dns";
import { activityText } from "../../i18n/activity-text";
import { userError } from "../../i18n/user-error";
import { recordActivity } from "../activity";
import {
  SETTINGS_ID,
  getInstanceSettings,
  loadSettings,
  type InstanceSettings,
} from "./settings-store";

// Ungated: every App that gets an address reads it, whoever creates it.
export async function generatedDomainZone(): Promise<string | null> {
  return (await loadSettings()).generatedDomainZone;
}

/** deplo.site, a blank or `*.zone` itself all mean the default; anything else must be a real domain. */
export function normalizeGeneratedZone(raw: string | null): string | null {
  const zone = (raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/^\*\./, "")
    .replace(/^\.+|\.+$/g, "");
  if (!zone || WILDCARD_SUFFIXES.includes(zone)) return null;
  if (!isValidPreviewBaseDomain(zone)) throw userError("instance.zoneInvalid");
  return zone;
}

// New addresses only: an App keeps the one it has, since visitors and links already use it.
export async function setGeneratedDomainZone(
  raw: string | null,
): Promise<InstanceSettings> {
  await requireInstanceAdmin();
  const teamId = await requireActiveTeamId();
  const user = (await getCurrentUser())!;
  const zone = normalizeGeneratedZone(raw);
  const now = nowIso();
  await getDb()
    .insert(instanceSettings)
    .values({ id: SETTINGS_ID, generatedDomainZone: zone, updatedAt: now })
    .onConflictDoUpdate({
      target: instanceSettings.id,
      set: { generatedDomainZone: zone, updatedAt: now },
    });
  await recordActivity(
    "instance",
    zone
      ? activityText("instance.generatedZone", { zone })
      : activityText("instance.generatedZoneDefault"),
    user.name,
    null,
    teamId,
  );
  return getInstanceSettings();
}
