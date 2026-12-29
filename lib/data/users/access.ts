import "server-only";

import { and, eq, like } from "drizzle-orm";
import { getDb } from "../../db/client";
import {
  memberships as membershipsTable,
  membershipCapabilities as membershipCapabilitiesTable,
} from "../../db/schema/control-plane/access-control";
import { users as usersTable } from "../../db/schema/control-plane/identity";
import { getCurrentUser } from "../../auth/current-user";
import {
  permissionName,
  requirePersonCapability,
  requireInstanceAdmin,
} from "../../membership";
import { userError } from "../../i18n/user-error";
import {
  NODE_GRANTABLE_CAPABILITIES,
  boundedBy,
  cleanCapabilities,
  sameCapabilities,
} from "../../membership-shared";
import { recordActivity } from "../activity";
import { assertAdminCoverage } from "../members/assignment";
import { teamFounderUserId } from "../members/roster";
import { assertNotInstanceOwnerOf } from "../instance-owner";
import { ensureTeamRoles } from "../roles/builtin-roles";
import { roleAssignment } from "../roles/role-assignment";
import {
  effectiveExtensionGrantsNow,
  extensionPermissionLabels,
  roleExtensionBeyond,
  roleExtensionGrants,
  syncExtensionGrants,
  writeMemberExtensionPermissions,
} from "../roles/extension-grants";
import { withView } from "../node-access/resolve";
import { clearNodeGrants } from "../node-access/grants";
import type { Capability, Membership } from "../../types/identity";
import type { AlertKey } from "../../types/notification";
import {
  activityText,
  type ActivityKey,
  type ActivityParams,
} from "../../i18n/activity-text";
import { replaceMemberCapabilities } from "../roles/member-capabilities";
import {
  type NodeGrantInput,
  resolveGrants,
  type Tx,
  writeNodeGrants,
} from "./node-grants";
import {
  listUserAccess,
  loadUserAccess,
  type UserTeamAccessDTO,
} from "./access-read";

export async function setUserTeamAccess(input: {
  userId: string;
  teamId: string;
  roleId: string;
  granular: boolean;
  grants?: NodeGrantInput[];
  capabilities?: Capability[];
  extensionPermissions?: string[];
}): Promise<UserTeamAccessDTO[]> {
  const { userId: actingUserId } = await requireInstanceAdmin();
  await writeAccess(actingUserId, input, null);
  return listUserAccess(input.userId);
}

export async function setMemberAccess(input: {
  userId: string;
  roleId: string;
  granular: boolean;
  grants?: NodeGrantInput[];
  capabilities?: Capability[];
  extensionPermissions?: string[];
}): Promise<UserTeamAccessDTO[]> {
  const {
    teamId,
    userId: actingUserId,
    membership,
  } = await requirePersonCapability("manage_members");
  await writeAccess(actingUserId, { ...input, teamId }, membership);
  return loadUserAccess(input.userId, teamId);
}

async function writeAccess(
  actingUserId: string,
  input: {
    userId: string;
    teamId: string;
    roleId: string;
    granular: boolean;
    grants?: NodeGrantInput[];
    capabilities?: Capability[];
    extensionPermissions?: string[];
  },
  actor: Membership | null,
): Promise<void> {
  const db = getDb();
  await ensureTeamRoles(db, input.teamId);
  const assignment = await roleAssignment(db, input.teamId, input.roleId);
  const effective = memberCapabilities(assignment, input);
  // Omitted, a new role brings its own function permissions, and the same role leaves the member's as they are.
  const ownExtension =
    input.extensionPermissions ??
    (await ownExtensionPermissions(db, input, assignment.roleId));
  const limited = assignment.scoped || input.granular;
  const roleExtension = await roleExtensionGrants(db, {
    roleId: assignment.roleId,
    scoped: limited,
  });
  const customCapabilities =
    !sameCapabilities(effective, assignment.capabilities) ||
    (ownExtension !== undefined &&
      !sameNames(
        await effectiveExtensionGrantsNow(db, ownExtension, limited),
        roleExtension,
      ));
  if (actor) {
    const beyond = [...assignment.capabilities, ...effective].filter(
      (c) => !actor.capabilities.includes(c) && !actor.outsidePlan?.includes(c),
    );
    if (beyond.length > 0)
      throw userError("teams.access.beyondYours", {
        permission: permissionName(beyond[0]),
      });
    const extBeyond = await roleExtensionBeyond(db, assignment, actor);
    if (extBeyond.length > 0)
      throw userError("teams.access.beyondYours", {
        permission: await extensionPermissionLabels(db, extBeyond),
      });
    if (assignment.rank === "owner" && actor.role !== "owner")
      throw userError("teams.access.ownerMakesOwner");
    const target = (
      await db
        .select({ role: membershipsTable.role })
        .from(membershipsTable)
        .where(
          and(
            eq(membershipsTable.userId, input.userId),
            eq(membershipsTable.teamId, input.teamId),
          ),
        )
        .limit(1)
    )[0];
    if (target?.role === "owner" && actor.role !== "owner")
      throw userError("teams.access.ownerChangesOwner");
  }
  const resolved = await resolveGrants(
    input.teamId,
    actingUserId,
    input.grants ?? [],
  );

  await db.transaction(async (tx) => {
    const m = await requireEditableMembership(
      tx,
      input.userId,
      input.teamId,
      actingUserId,
    );
    await assertAdminCoverage(tx, input.teamId, input.userId, effective);
    await tx
      .update(membershipsTable)
      .set({
        role: assignment.rank,
        roleId: assignment.roleId,
        granular: input.granular,
        customCapabilities,
      })
      .where(eq(membershipsTable.id, m.id));
    await replaceMemberCapabilities(tx, [m.id], effective);
    const wanted =
      ownExtension ??
      (m.roleId === assignment.roleId ? undefined : roleExtension);
    if (customCapabilities && wanted !== undefined)
      await writeMemberExtensionPermissions(
        tx,
        m.id,
        wanted,
        actor,
        roleExtension,
      );
    await syncExtensionGrants(tx, { membershipIds: [m.id] });
    if (input.granular || input.grants !== undefined || m.granular) {
      await clearNodeGrants(tx, input.userId, input.teamId);
      await writeNodeGrants(tx, input.userId, resolved);
    }
  });

  await recordUserAccess(
    input.userId,
    input.teamId,
    input.granular
      ? "members.accessNodes"
      : customCapabilities
        ? "members.accessCustomBase"
        : "members.accessRole",
    {
      role: assignment.name,
      ...(input.granular && { count: resolved.length }),
    },
  );
}

// What a member with a set of their own holds beside `roleId`; undefined when they hold what the role gives.
async function ownExtensionPermissions(
  db: ReturnType<typeof getDb>,
  of: { userId: string; teamId: string },
  roleId: string,
): Promise<string[] | undefined> {
  const [m] = await db
    .select({ id: membershipsTable.id })
    .from(membershipsTable)
    .where(
      and(
        eq(membershipsTable.userId, of.userId),
        eq(membershipsTable.teamId, of.teamId),
        eq(membershipsTable.roleId, roleId),
        eq(membershipsTable.customCapabilities, true),
      ),
    )
    .limit(1);
  if (!m) return undefined;
  const rows = await db
    .select({ name: membershipCapabilitiesTable.capability })
    .from(membershipCapabilitiesTable)
    .where(
      and(
        eq(membershipCapabilitiesTable.membershipId, m.id),
        like(membershipCapabilitiesTable.capability, "ext.%"),
      ),
    );
  return rows.map((r) => r.name);
}

const sameNames = (a: string[], b: string[]) =>
  new Set(a).size === new Set(b).size && a.every((n) => b.includes(n));

function memberCapabilities(
  assignment: { capabilities: Capability[]; scoped: boolean },
  input: { granular: boolean; capabilities?: Capability[] },
): Capability[] {
  const own = input.capabilities
    ? withView(cleanCapabilities(input.capabilities, "viewer"))
    : assignment.capabilities;
  return input.granular || assignment.scoped
    ? boundedBy(own, NODE_GRANTABLE_CAPABILITIES)
    : own;
}

export async function requireEditableMembership(
  tx: Tx,
  userId: string,
  teamId: string,
  actingUserId: string,
): Promise<{ id: string; roleId: string | null; granular: boolean }> {
  if (userId === actingUserId) throw userError("teams.access.changeYourself");
  if (userId === (await teamFounderUserId(tx, teamId)))
    throw userError("teams.access.primaryOwner");
  await assertNotInstanceOwnerOf(tx, userId, actingUserId);
  const rows = await tx
    .select({
      id: membershipsTable.id,
      roleId: membershipsTable.roleId,
      granular: membershipsTable.granular,
    })
    .from(membershipsTable)
    .where(
      and(
        eq(membershipsTable.userId, userId),
        eq(membershipsTable.teamId, teamId),
      ),
    )
    .limit(1);
  if (!rows[0]) throw userError("teams.access.notMember");
  return rows[0];
}

export async function recordUserAccess(
  userId: string,
  teamId: string,
  key: ActivityKey,
  params: ActivityParams = {},
  alert: AlertKey = "member_access_changed",
): Promise<void> {
  const rows = await getDb()
    .select({ username: usersTable.username })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  const username = rows[0]?.username ?? "a user";
  const actor = (await getCurrentUser())?.name ?? "Someone";
  await recordActivity(
    "member",
    activityText(key, { ...params, username }),
    actor,
    null,
    teamId,
    alert,
  );
}
