import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { actorName } from "../../auth/current-user";
import { requireCapability } from "../../membership";
import { activityText } from "../../i18n/activity-text";
import { userError } from "../../i18n/user-error";
import { recordActivity } from "../activity";
import { requireAppCapability } from "../node-access";

export const PRIORITIES = ["low", "normal", "high"] as const;
export type Priority = (typeof PRIORITIES)[number];

export function asPriority(value: string): Priority {
  return PRIORITIES.find((p) => p === value) ?? "normal";
}

async function write(
  kind: "app" | "database",
  teamId: string,
  id: string,
  priority: Priority,
): Promise<void> {
  if (!PRIORITIES.includes(priority)) throw userError("teams.quota.priority");
  const table = kind === "app" ? appsTable : databasesTable;
  const updated = await getDb()
    .update(table)
    .set({ resourcePriority: priority })
    .where(and(eq(table.id, id), eq(table.teamId, teamId)))
    .returning({ id: table.id });
  if (!updated.length)
    throw userError(kind === "app" ? "apps.notFound" : "databases.notFound");
  await recordActivity(
    kind,
    activityText("teams.priority", { priority }),
    await actorName(),
    kind === "app" ? id : null,
    teamId,
    null,
    kind === "database" ? id : null,
  );
}

export async function setAppPriority(
  appId: string,
  priority: Priority,
): Promise<void> {
  const { membership } = await requireAppCapability(appId, "configure_apps");
  await write("app", membership.teamId, appId, priority);
}

export async function setDatabasePriority(
  databaseId: string,
  priority: Priority,
): Promise<void> {
  const { membership } = await requireCapability("configure_databases");
  await write("database", membership.teamId, databaseId, priority);
}
