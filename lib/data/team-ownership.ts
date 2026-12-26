import "server-only";

import { and, eq } from "drizzle-orm";
import { getDb, type DbTx } from "../db/client";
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
import { activityText } from "../i18n/activity-text";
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

  const targetUsername = await getDb().transaction(async (tx) => {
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

    await crownMember(tx, teamId, {
      userId: input.userId,
      membershipId: target.membershipId,
    });
    return target.username;
  });

  await recordActivity(
    "member",
    activityText("teams.ownershipTransferred", {
      username: targetUsername,
    }),
    actor.username,
    null,
    teamId,
    "team_ownership_changed",
  );
}

/** Makes a member the primary owner: the Owner role, with the whole team in reach. */
export async function crownMember(
  tx: DbTx,
  teamId: string,
  { userId, membershipId }: { userId: string; membershipId: string },
): Promise<void> {
  await tx
    .update(membershipsTable)
    .set({
      role: "owner",
      roleId: (await ensureTeamRoles(tx, teamId)).get("owner") ?? null,
      granular: false,
      customCapabilities: false,
    })
    .where(eq(membershipsTable.id, membershipId));
  await tx
    .delete(membershipCapabilitiesTable)
    .where(
      and(
        eq(membershipCapabilitiesTable.membershipId, membershipId),
        memberCapabilityRow,
      ),
    );
  await tx.insert(membershipCapabilitiesTable).values(
    capabilitiesForRole("owner").map((c) => ({
      membershipId,
      capability: c,
    })),
  );
  await syncExtensionGrants(tx, { membershipIds: [membershipId] });
  await clearNodeGrants(tx, userId, teamId);
  await tx
    .update(teamsTable)
    .set({ founderUserId: userId })
    .where(eq(teamsTable.id, teamId));
}
