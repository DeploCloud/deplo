import "server-only";

import { and, eq } from "drizzle-orm";
import { getDb } from "../db/client";
import {
  membershipCapabilities as membershipCapabilitiesTable,
  memberships as membershipsTable,
} from "../db/schema/control-plane/access-control";
import {
  teams as teamsTable,
  users as usersTable,
} from "../db/schema/control-plane/identity";
import { assertUser } from "../auth/current-user";
import { requirePersonalSession } from "../auth/request-context";
import { requireCapability } from "../membership";
import { capabilitiesForRole } from "../membership-shared";
import { recordActivity } from "./activity";
import { userError } from "../i18n/user-error";
import { ensureTeamRoles } from "./roles/builtin-roles";
import {
  memberCapabilityRow,
  syncExtensionGrants,
} from "./roles/extension-grants";
import { clearNodeGrants } from "./node-grants";
import { stepUpCode, stepUpPassword } from "./two-factor";

export async function transferTeamOwnership(input: {
  userId: string;
  password: string;
  code?: string;
}): Promise<void> {
  requirePersonalSession("team ownership");
  const { teamId, userId: actingUserId } =
    await requireCapability("manage_team");
  const actor = await assertUser();
  if (input.userId === actingUserId)
    throw userError("teams.ownership.alreadyYours");

  await stepUpPassword(input.password);
  if (actor.twoFactorEnabled) await stepUpCode(input.code ?? "");

  const db = getDb();
  const ownerRoleId = (await ensureTeamRoles(db, teamId)).get("owner") ?? null;
  const ownerCapabilities = capabilitiesForRole("owner");

  const targetUsername = await db.transaction(async (tx) => {
    const team = (
      await tx
        .select({ founderUserId: teamsTable.founderUserId })
        .from(teamsTable)
        .where(eq(teamsTable.id, teamId))
        .for("update")
        .limit(1)
    )[0];
    if (!team) throw userError("teams.notFound");
    if (team.founderUserId === null) throw userError("teams.ownership.none");
    if (team.founderUserId !== actingUserId)
      throw userError("teams.ownership.ownerOnly");

    const target = (
      await tx
        .select({
          membershipId: membershipsTable.id,
          username: usersTable.username,
          suspended: usersTable.suspended,
        })
        .from(membershipsTable)
        .innerJoin(usersTable, eq(usersTable.id, membershipsTable.userId))
        .where(
          and(
            eq(membershipsTable.userId, input.userId),
            eq(membershipsTable.teamId, teamId),
          ),
        )
        .limit(1)
    )[0];
    if (!target) throw userError("teams.ownership.notMember");
    if (target.suspended) throw userError("teams.ownership.suspended");

    await tx
      .update(membershipsTable)
      .set({
        role: "owner",
        roleId: ownerRoleId,
        granular: false,
        customCapabilities: false,
      })
      .where(
        and(
          eq(membershipsTable.userId, input.userId),
          eq(membershipsTable.teamId, teamId),
        ),
      );
    await tx
      .delete(membershipCapabilitiesTable)
      .where(
        and(
          eq(membershipCapabilitiesTable.membershipId, target.membershipId),
          memberCapabilityRow,
        ),
      );
    await tx.insert(membershipCapabilitiesTable).values(
      ownerCapabilities.map((c) => ({
        membershipId: target.membershipId,
        capability: c,
      })),
    );
    await syncExtensionGrants(tx, { membershipIds: [target.membershipId] });
    await clearNodeGrants(tx, input.userId, teamId);

    await tx
      .update(teamsTable)
      .set({ founderUserId: input.userId })
      .where(eq(teamsTable.id, teamId));
    return target.username;
  });

  await recordActivity(
    "member",
    `Transferred ownership of this team to @${targetUsername}`,
    actor.username,
    null,
    teamId,
    "team_ownership_changed",
  );
}
