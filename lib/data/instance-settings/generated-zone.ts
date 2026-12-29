import "server-only";

import { actorName } from "../../auth/current-user";
import { requireActiveTeamId, requireInstanceAdmin } from "../../membership";
import { isValidPreviewBaseDomain } from "../../deploy/domains";
import { WILDCARD_SUFFIXES } from "../../domains/wildcard-dns";
import { activityText } from "../../i18n/activity-text";
import { saveInstanceSettings } from "./save";
import { userError } from "../../i18n/user-error";
import { recordActivity } from "../activity";
import {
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
  const actor = await actorName();
  const zone = normalizeGeneratedZone(raw);
  await saveInstanceSettings({ generatedDomainZone: zone });
  await recordActivity(
    "instance",
    zone
      ? activityText("instance.generatedZone", { zone })
      : activityText("instance.generatedZoneDefault"),
    actor,
    null,
    teamId,
  );
  return getInstanceSettings();
}
