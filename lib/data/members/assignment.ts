import "server-only";

import { and, eq } from "drizzle-orm";
import { getDb, type DbTx } from "../../db/client";
import {
  memberships as membershipsTable,
  membershipCapabilities as membershipCapabilitiesTable,
} from "../../db/schema/control-plane/access-control";
import { users as usersTable } from "../../db/schema/control-plane/identity";
import { newId, nowIso } from "../../ids";
import { avatarUrlFor } from "../../avatar";
import { requirePersonCapability } from "../../membership";
import {
  NODE_GRANTABLE_CAPABILITIES,
  cleanCapabilities,
} from "../../membership-shared";
import { ensureTeamRoles } from "../roles/builtin-roles";
import { matchTeamRole, roleAssignment } from "../roles/role-assignment";
import {
  CRITICAL_CAPABILITIES,
  adminHolders,
  replaceMemberCapabilities,
} from "../roles/member-capabilities";
import {
  roleExtensionBeyond,
  roleExtensionGrants,
  syncExtensionGrants,
  writeMemberExtensionPermissions,
} from "../roles/extension-grants";
import { boundedBy, withView } from "../folders/access";
import { recordActivity } from "../activity";
import { actorName } from "./activity-actor";
import { teamFounderUserId, type MemberDTO } from "./roster";
import { assertNotInstanceOwnerOf } from "../instance-owner";
import type { Capability, Membership, Role } from "../../types/identity";
import { userError } from "../../i18n/user-error";
import { activityText } from "../../i18n/activity-text";
import { currentLocale } from "../../i18n/request-locale";
import { roleText } from "../../i18n/role-text";

interface ResolvedAssignment {
  rank: Role;
  roleId: string | null;
  roleName: string | null;
  capabilities: Capability[];
}

async function resolveAssignment(
  db: ReturnType<typeof getDb> | DbTx,
  teamId: string,
  input: { roleId?: string; role?: Role; capabilities?: Capability[] },
  actor: Membership,
  // The rank of a hand-picked set that names none.
  unnamedRank: Role,
): Promise<ResolvedAssignment> {
  const givable = [...actor.capabilities, ...(actor.outsidePlan ?? [])];
  if (input.roleId) {
    const a = await roleAssignment(db, teamId, input.roleId);
    const beyond = a.capabilities.filter((c) => !givable.includes(c));
    if (
      beyond.length > 0 ||
      (await roleExtensionBeyond(db, a, actor)).length > 0
    )
      throw userError("members.roleBeyondYours", {
        role: (locale) => roleText(locale, "name", a.name),
      });
    return {
      rank: a.rank,
      roleId: a.roleId,
      roleName: a.name,
      capabilities: a.capabilities,
    };
  }
  const rank =
    input.role ?? (input.capabilities?.length ? unnamedRank : undefined);
  if (!rank) throw userError("members.roleRequired");
  const raw = cleanCapabilities(input.capabilities, rank);
  const caps = withView(boundedBy(raw, givable));
  const matched = await matchTeamRole(db, teamId, rank, caps);
  // The member takes the matched role's function permissions too: bounded like an assigned role.
  if (
    matched &&
    (
      await roleExtensionBeyond(
        db,
        { roleId: matched.id, scoped: false },
        actor,
      )
    ).length > 0
  )
    throw userError("members.roleBeyondYours", {
      role: (locale) => roleText(locale, "name", matched.name),
    });
  return {
    rank,
    roleId: matched?.id ?? null,
    roleName: matched?.name ?? null,
    capabilities: caps,
  };
}

export async function addExistingMember(input: {
  userId: string;
  roleId?: string;
  role?: Role;
  capabilities?: Capability[];
}): Promise<MemberDTO> {
  const { membership } = await requirePersonCapability("manage_members");
  const teamId = membership.teamId;
  const db = getDb();
  await ensureTeamRoles(db, teamId);
  const assignment = await resolveAssignment(
    db,
    teamId,
    input,
    membership,
    "member",
  );
  if (assignment.rank === "owner" && membership.role !== "owner")
    throw userError("members.ownerAddsOwner");
  const caps = assignment.capabilities;
  const targetRows = await db
    .select({
      id: usersTable.id,
      username: usersTable.username,
      name: usersTable.name,
      avatarColor: usersTable.avatarColor,
      image: usersTable.image,
      email: usersTable.email,
      isInstanceAdmin: usersTable.isInstanceAdmin,
    })
    .from(usersTable)
    .where(eq(usersTable.id, input.userId))
    .limit(1);
  const target = targetRows[0];
  if (!target) throw userError("account.userNotFound");

  const now = nowIso();
  const membershipId = newId("mbr");
  // Not membershipFor: it applies the target's own sign-in gates, which would answer with their 2FA error.
  await db.transaction(async (tx) => {
    const inserted = await tx
      .insert(membershipsTable)
      .values({
        id: membershipId,
        userId: target.id,
        teamId,
        role: assignment.rank,
        roleId: assignment.roleId,
        createdAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: membershipsTable.id });
    if (inserted.length === 0) throw userError("members.alreadyMember");
    await tx
      .insert(membershipCapabilitiesTable)
      .values(caps.map((c) => ({ membershipId, capability: c })));
    await syncExtensionGrants(tx, { membershipIds: [membershipId] });
  });
  await recordActivity(
    "member",
    activityText("members.joined", { username: target.username }),
    await actorName(),
    null,
    teamId,
    "member_joined",
  );
  return {
    userId: target.id,
    membershipId,
    username: target.username,
    name: target.name,
    avatarUrl: avatarUrlFor(target),
    role: assignment.rank,
    roleId: assignment.roleId,
    roleName:
      assignment.roleName &&
      roleText(currentLocale(), "name", assignment.roleName),
    roleScoped: false,
    capabilities: caps,
    accessDelta: null,
    tokenCount: 0,
    agentCount: 0,
    isPrimaryOwner: false,
    isInstanceAdmin: target.isInstanceAdmin ?? false,
    avatarColor: target.avatarColor,
    createdAt: now,
  };
}

export async function assertAdminCoverage(
  tx: DbTx,
  teamId: string,
  targetUserId: string,
  nextCaps: Capability[] | null,
): Promise<void> {
  const all = await adminHolders(tx, teamId);
  for (const cap of CRITICAL_CAPABILITIES) {
    if (nextCaps?.includes(cap)) continue;
    const holders = all.filter((h) => h.capability === cap);
    const active = holders.filter((h) => !h.suspended);
    // Someone suspended administers nothing, so the last person who can sign in stays an administrator.
    const counted = active.some((h) => h.userId === targetUserId)
      ? active
      : holders;
    if (!counted.some((h) => h.userId !== targetUserId))
      throw userError("members.keepAdmin", { cap });
  }
}

export async function updateMember(input: {
  userId: string;
  roleId?: string;
  role?: Role;
  capabilities?: Capability[];
}): Promise<void> {
  const {
    teamId,
    userId: actingUserId,
    membership,
  } = await requirePersonCapability("manage_members");
  const actorIsOwner = membership.role === "owner";
  if (input.userId === actingUserId && !actorIsOwner)
    throw userError("members.changeYourself");
  const db = getDb();
  const builtin = await ensureTeamRoles(db, teamId);
  const [target] = await db
    .select({ role: membershipsTable.role })
    .from(membershipsTable)
    .where(
      and(
        eq(membershipsTable.userId, input.userId),
        eq(membershipsTable.teamId, teamId),
      ),
    )
    .limit(1);
  if (!target) throw userError("members.notFound");
  const assignment = await resolveAssignment(
    db,
    teamId,
    input,
    membership,
    target.role as Role,
  );
  await db.transaction(async (tx) => {
    const founderId = await teamFounderUserId(tx, teamId);
    const rows = await tx
      .select({
        id: membershipsTable.id,
        role: membershipsTable.role,
        granular: membershipsTable.granular,
      })
      .from(membershipsTable)
      .where(
        and(
          eq(membershipsTable.userId, input.userId),
          eq(membershipsTable.teamId, teamId),
        ),
      )
      .limit(1);
    const m = rows[0];
    if (!m) throw userError("members.notFound");
    const caps = m.granular
      ? boundedBy(assignment.capabilities, NODE_GRANTABLE_CAPABILITIES)
      : assignment.capabilities;
    // The founder's role and capabilities are immutable, instance admins included, so the creator can never be locked out.
    if (input.userId === founderId) {
      throw userError("members.primaryOwner");
    }
    await assertNotInstanceOwnerOf(tx, input.userId, actingUserId);
    if (m.role === "owner" && !actorIsOwner) {
      throw userError("members.ownerChangesOwner");
    }
    if (assignment.rank === "owner" && !actorIsOwner) {
      throw userError("members.ownerGrantsOwner");
    }
    await assertAdminCoverage(tx, teamId, input.userId, caps);
    await tx
      .update(membershipsTable)
      .set({
        role: assignment.rank,
        roleId: assignment.roleId,
        customCapabilities: false,
      })
      .where(eq(membershipsTable.id, m.id));
    await replaceMemberCapabilities(tx, [m.id], caps);
    // A hand-picked set of another rank: what that rank's role gives, cut to the actor's like its capabilities.
    if (assignment.roleId === null && m.role !== assignment.rank) {
      const rank = await roleAssignment(
        tx,
        teamId,
        builtin.get(assignment.rank)!,
      );
      const beyond = await roleExtensionBeyond(tx, rank, membership);
      await writeMemberExtensionPermissions(
        tx,
        m.id,
        (await roleExtensionGrants(tx, rank)).filter(
          (n) => !beyond.includes(n),
        ),
        null,
      );
    }
    await syncExtensionGrants(tx, { membershipIds: [m.id] });
  });
  const username = await usernameOf(input.userId);
  await recordActivity(
    "member",
    assignment.roleName
      ? activityText("members.accessRole", {
          username,
          role: assignment.roleName,
        })
      : activityText("members.accessCustom", { username }),
    await actorName(),
    null,
    teamId,
    "member_access_changed",
  );
}

async function usernameOf(userId: string): Promise<string> {
  const rows = await getDb()
    .select({ username: usersTable.username })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  return rows[0]?.username ?? "a member";
}
