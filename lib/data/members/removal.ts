import "server-only";

import { and, eq } from "drizzle-orm";
import { getDb } from "../../db/client";
import { memberships as membershipsTable } from "../../db/schema/control-plane/access-control";
import { users as usersTable } from "../../db/schema/control-plane/identity";
import { requirePersonCapability } from "../../membership";
import { recordActivity } from "../activity";
import {
  clearNodeGrants,
  handOverFolders,
  recordFoldersHanded,
} from "../node-access/grants";
import { deleteMemberPushSubscriptions } from "../../notify/web-push";
import { actorName } from "./activity-actor";
import { assertAdminCoverage } from "./assignment";
import { teamFounderUserId } from "./roster";
import { assertNotInstanceOwnerOf } from "../instance-owner";
import { userError } from "../../i18n/user-error";
import { activityText } from "../../i18n/activity-text";

export async function removeMember(userId: string): Promise<void> {
  const {
    teamId,
    userId: actingUserId,
    membership,
  } = await requirePersonCapability("manage_members");
  const actorIsOwner = membership.role === "owner";
  if (userId === actingUserId) throw userError("members.removeYourself");
  let username = "";
  let handed = 0;
  await getDb().transaction(async (tx) => {
    const founderId = await teamFounderUserId(tx, teamId);
    const rows = await tx
      .select({ id: membershipsTable.id, role: membershipsTable.role })
      .from(membershipsTable)
      .where(
        and(
          eq(membershipsTable.userId, userId),
          eq(membershipsTable.teamId, teamId),
        ),
      )
      .limit(1);
    const m = rows[0];
    if (!m) throw userError("members.notFound");
    if (userId === founderId) {
      throw userError("members.primaryOwnerRemoved");
    }
    await assertNotInstanceOwnerOf(tx, userId, actingUserId);
    if (m.role === "owner" && !actorIsOwner) {
      throw userError("members.ownerRemovesOwner");
    }
    await assertAdminCoverage(tx, teamId, userId, null);
    const u = await tx
      .select({ username: usersTable.username })
      .from(usersTable)
      .where(eq(usersTable.id, userId))
      .limit(1);
    username = u[0]?.username ?? "";
    // A grant hangs off the node it names and a folder off its owner, so neither leaves with the membership row.
    await clearNodeGrants(tx, userId, teamId);
    await deleteMemberPushSubscriptions(tx, teamId, userId);
    handed = await handOverFolders(
      tx,
      userId,
      teamId,
      founderId ?? actingUserId,
    );
    await tx.delete(membershipsTable).where(eq(membershipsTable.id, m.id));
  });
  await recordActivity(
    "member",
    activityText("members.left", { username: username || "a member" }),
    await actorName(),
    null,
    teamId,
    "member_removed",
  );
  await recordFoldersHanded(userId, teamId, handed);
}
