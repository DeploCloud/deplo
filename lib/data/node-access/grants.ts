import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { getDb, type DbTx } from "../../db/client";
import {
  appGrants as appGrantsTable,
  environmentGrants as environmentGrantsTable,
  folderGrants as folderGrantsTable,
  projectGrants as projectGrantsTable,
} from "../../db/schema/control-plane/access-control";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { users as usersTable } from "../../db/schema/control-plane/identity";
import {
  environments as environmentsTable,
  folders as foldersTable,
  projects as projectsTable,
} from "../../db/schema/control-plane/projects";
import { getCurrentUser } from "../../auth/current-user";
import { recordActivity } from "../activity";
import { activityText } from "../../i18n/activity-text";

export async function clearNodeGrants(
  tx: DbTx,
  userId: string,
  teamId: string,
): Promise<void> {
  const projectIds = tx
    .select({ id: projectsTable.id })
    .from(projectsTable)
    .where(eq(projectsTable.teamId, teamId));
  const folderIds = tx
    .select({ id: foldersTable.id })
    .from(foldersTable)
    .where(eq(foldersTable.teamId, teamId));
  const appIds = tx
    .select({ id: appsTable.id })
    .from(appsTable)
    .where(eq(appsTable.teamId, teamId));
  const environmentIds = tx
    .select({ id: environmentsTable.id })
    .from(environmentsTable)
    .where(inArray(environmentsTable.projectId, projectIds));
  await tx
    .delete(projectGrantsTable)
    .where(
      and(
        eq(projectGrantsTable.userId, userId),
        inArray(projectGrantsTable.projectId, projectIds),
      ),
    );
  await tx
    .delete(folderGrantsTable)
    .where(
      and(
        eq(folderGrantsTable.userId, userId),
        inArray(folderGrantsTable.folderId, folderIds),
      ),
    );
  await tx
    .delete(appGrantsTable)
    .where(
      and(
        eq(appGrantsTable.userId, userId),
        inArray(appGrantsTable.appId, appIds),
      ),
    );
  await tx
    .delete(environmentGrantsTable)
    .where(
      and(
        eq(environmentGrantsTable.userId, userId),
        inArray(environmentGrantsTable.environmentId, environmentIds),
      ),
    );
}

export async function handOverFolders(
  tx: DbTx,
  userId: string,
  teamId: string,
  newOwnerId: string,
): Promise<number> {
  const moved = await tx
    .update(foldersTable)
    .set({ ownerUserId: newOwnerId })
    .where(
      and(
        eq(foldersTable.teamId, teamId),
        eq(foldersTable.ownerUserId, userId),
      ),
    )
    .returning({ id: foldersTable.id });
  return moved.length;
}

export async function recordFoldersHanded(
  userId: string,
  teamId: string,
  handed: number,
): Promise<void> {
  if (handed === 0) return;
  const rows = await getDb()
    .select({ username: usersTable.username })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  await recordActivity(
    "member",
    activityText("members.foldersHanded", {
      count: handed,
      username: rows[0]?.username ?? "a user",
    }),
    (await getCurrentUser())?.name ?? "Someone",
    null,
    teamId,
    "member_access_changed",
  );
}
