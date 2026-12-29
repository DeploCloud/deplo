import "server-only";

import { eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import { actorName } from "../../auth/current-user";
import { requireActiveTeamId, requireInstanceAdmin } from "../../membership";
import { recordActivity } from "../activity";
import { SETTINGS_ID } from "../instance-settings/settings-store";
import { activityText } from "../../i18n/activity-text";
import { saveInstanceSettings } from "../instance-settings/save";

/** Whether this instance is offered canary (pre-release) versions of Deplo. Agents follow the panel's pin, never the channel. */
export async function canaryReleasesEnabled(): Promise<boolean> {
  const rows = await getDb()
    .select({ canary: instanceSettings.canaryReleases })
    .from(instanceSettings)
    .where(eq(instanceSettings.id, SETTINGS_ID))
    .limit(1);
  return rows[0]?.canary ?? false;
}

export async function setCanaryReleases(enabled: boolean): Promise<void> {
  await requireInstanceAdmin();
  const teamId = await requireActiveTeamId();
  if ((await canaryReleasesEnabled()) === enabled) return;
  await saveInstanceSettings({
    canaryReleases: enabled,
    // Developer mode, and the risk an admin took on automatic updates, live on top of the canary channel.
    ...(!enabled && {
      devMode: false,
      devModeUnlocked: false,
      autoUpdatesPrerelease: false,
    }),
  });
  const actor = await actorName();
  await recordActivity(
    "instance",
    activityText(enabled ? "instance.canaryOn" : "instance.canaryOff"),
    actor,
    null,
    teamId,
  );
}
