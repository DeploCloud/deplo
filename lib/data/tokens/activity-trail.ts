import "server-only";

import { recordActivity } from "../activity";
import { getCurrentUser } from "../../auth/current-user";
import type { AlertKey } from "../../types/notification";
import type { ActivityText } from "../../i18n/activity-text";

export async function trail(
  teamIds: string[],
  text: ActivityText,
  alert: AlertKey | null = null,
  type: "security" | "mcp" = "security",
): Promise<void> {
  const actor = await actorName();
  for (const teamId of teamIds)
    await recordActivity(type, text, actor, null, teamId, alert);
}

async function actorName(): Promise<string> {
  return (await getCurrentUser())?.name ?? "an admin";
}
