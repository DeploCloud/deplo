import "server-only";

import { and, eq, inArray, notExists, sql } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { memberships as membershipsTable } from "../../db/schema/control-plane/access-control";
import {
  teams as teamsTable,
  users as usersTable,
} from "../../db/schema/control-plane/identity";
import { requireInstanceAdmin } from "../../membership";
import { isStaffUser } from "../../auth/staff-two-factor";
import { userError } from "../../i18n/user-error";
import { withKeyedLock } from "../keyed-mutex";
import { instanceOwnerUserId } from "../instance-owner";
import { purgeTeam } from "../team-delete";
import { isHostingProfile } from "../hosting/profile";
import { lifecycleLock } from "./suspension";

/** Staff: whether a team goes with its last App. Never the team's own setting. */
export async function setTeamDeleteWhenEmpty(
  teamId: string,
  on: boolean,
): Promise<boolean> {
  await requireInstanceAdmin();
  return markTeamDeleteWhenEmpty(teamId, on);
}

/** Ungated, for whoever provisions a team for its Apps alone (the hosting "app" team). */
export async function markTeamDeleteWhenEmpty(
  teamId: string,
  on: boolean,
): Promise<boolean> {
  const rows = await getDb()
    .update(teamsTable)
    .set({ deleteWhenEmpty: on })
    .where(eq(teamsTable.id, teamId))
    .returning({ id: teamsTable.id });
  if (!rows.length) throw userError("teams.notFound");
  return on;
}

/** After an App delete: a team marked delete-when-empty with no App left goes, and so does whoever it leaves with no team. */
export async function deleteTeamIfEmpty(teamId: string): Promise<boolean> {
  const db = getDb();
  const marked = async () =>
    (
      await db
        .select({ on: teamsTable.deleteWhenEmpty })
        .from(teamsTable)
        .where(eq(teamsTable.id, teamId))
        .limit(1)
    )[0]?.on === true;
  if (!(await marked())) return false;
  const members = (
    await db
      .select({ userId: membershipsTable.userId })
      .from(membershipsTable)
      .where(eq(membershipsTable.teamId, teamId))
  ).map((m) => m.userId);
  const purged = await withKeyedLock(lifecycleLock(teamId), async () => {
    if (!(await marked())) return false;
    if ((await db.$count(appsTable, eq(appsTable.teamId, teamId))) > 0)
      return false;
    return purgeTeam(teamId);
  });
  if (purged) await deleteUsersLeftWithoutTeam(members);
  return purged;
}

// Only a hosting Deplo's accounts exist for their team; a standard Deplo keeps its people (decision 2026-12-25).
export async function deleteUsersLeftWithoutTeam(
  userIds: string[],
): Promise<void> {
  if (!userIds.length || !(await isHostingProfile())) return;
  const db = getDb();
  const owner = await instanceOwnerUserId();
  const alone = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(
      and(
        inArray(usersTable.id, userIds),
        notExists(
          db
            .select({ one: sql`1` })
            .from(membershipsTable)
            .where(eq(membershipsTable.userId, usersTable.id)),
        ),
      ),
    );
  for (const u of alone) {
    // Staff keep their account: it is how they reach the instance, not the team.
    if (u.id === owner || (await isStaffUser(u.id))) continue;
    await db.delete(usersTable).where(eq(usersTable.id, u.id));
  }
}
