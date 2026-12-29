import "server-only";

import { and, eq } from "drizzle-orm";
import { getDb } from "../../db/client";
import {
  memberships as membershipsTable,
  membershipCapabilities as membershipCapabilitiesTable,
} from "../../db/schema/control-plane/access-control";
import { newId, nowIso } from "../../ids";
import { requireInstanceAdmin } from "../../membership";
import { userError } from "../../i18n/user-error";
import { assertAdminCoverage } from "../members/assignment";
import { teamFounderUserId } from "../members/roster";
import { ensureTeamRoles } from "../roles/builtin-roles";
import { roleAssignment } from "../roles/role-assignment";
import { syncExtensionGrants } from "../roles/extension-grants";
import {
  clearNodeGrants,
  handOverFolders,
  recordFoldersHanded,
} from "../node-access/grants";
import { deleteMemberPushSubscriptions } from "../../notify/web-push";
import { listUserAccess, type UserTeamAccessDTO } from "./access-read";
import { recordUserAccess, requireEditableMembership } from "./access";

export async function addUserToTeam(input: {
  userId: string;
  teamId: string;
  roleId: string;
}): Promise<UserTeamAccessDTO[]> {
  const { userId: actingUserId } = await requireInstanceAdmin();
  if (input.userId === actingUserId)
    throw userError("teams.access.addYourself");
  const db = getDb();
  await ensureTeamRoles(db, input.teamId);
  const assignment = await roleAssignment(db, input.teamId, input.roleId);

  await db.transaction(async (tx) => {
    const existing = await tx
      .select({ id: membershipsTable.id })
      .from(membershipsTable)
      .where(
        and(
          eq(membershipsTable.userId, input.userId),
          eq(membershipsTable.teamId, input.teamId),
        ),
      )
      .limit(1);
    if (existing[0]) throw userError("teams.access.alreadyMember");
    const membershipId = newId("mem");
    await tx.insert(membershipsTable).values({
      id: membershipId,
      userId: input.userId,
      teamId: input.teamId,
      role: assignment.rank,
      roleId: assignment.roleId,
      granular: false,
      createdAt: nowIso(),
    });
    await tx.insert(membershipCapabilitiesTable).values(
      assignment.capabilities.map((c) => ({
        membershipId,
        capability: c,
      })),
    );
    await syncExtensionGrants(tx, { membershipIds: [membershipId] });
  });

  await recordUserAccess(
    input.userId,
    input.teamId,
    "members.accessAdded",
    { role: assignment.name },
    "member_joined",
  );
  return listUserAccess(input.userId);
}

export async function removeUserFromTeam(input: {
  userId: string;
  teamId: string;
}): Promise<UserTeamAccessDTO[]> {
  const { userId: actingUserId } = await requireInstanceAdmin();
  let handed = 0;
  await getDb().transaction(async (tx) => {
    const m = await requireEditableMembership(
      tx,
      input.userId,
      input.teamId,
      actingUserId,
    );
    await assertAdminCoverage(tx, input.teamId, input.userId, null);
    await clearNodeGrants(tx, input.userId, input.teamId);
    await deleteMemberPushSubscriptions(tx, input.teamId, input.userId);
    handed = await handOverFolders(
      tx,
      input.userId,
      input.teamId,
      (await teamFounderUserId(tx, input.teamId)) ?? actingUserId,
    );
    await tx.delete(membershipsTable).where(eq(membershipsTable.id, m.id));
  });
  await recordUserAccess(
    input.userId,
    input.teamId,
    "members.accessRemoved",
    {},
    "member_removed",
  );
  await recordFoldersHanded(input.userId, input.teamId, handed);
  return listUserAccess(input.userId);
}
