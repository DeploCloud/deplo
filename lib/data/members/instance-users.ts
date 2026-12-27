import "server-only";

import { eq, or } from "drizzle-orm";
import { getDb } from "../../db/client";
import { memberships as membershipsTable } from "../../db/schema/control-plane/access-control";
import {
  teams as teamsTable,
  users as usersTable,
} from "../../db/schema/control-plane/identity";
import {
  passkey as passkeyTable,
  twoFactor as twoFactorTable,
} from "../../db/schema/auth";
import { setUserPassword } from "../../auth/password-credential";
import { revokeLinkSessions } from "../../auth/link-sessions";
import { revokeAllSessions } from "../../auth/session-records";
import { isStaffUser } from "../../auth/staff-two-factor";
import { assertPasswordPolicy } from "../../auth/credential-rules";
import { assertPasswordNotPwned } from "../../pwned-password";
import { avatarUrlFor, teamAvatarUrl } from "../../avatar";
import { instanceOwnerUserId } from "../instance-owner";
import { requireInstanceAdmin, userInstanceGrants } from "../../membership";
import { currentLocale } from "../../i18n/request-locale";
import {
  instancePermissionGroups,
  setUserInstanceGrants,
  type ExtensionPermissionGroup,
} from "../roles/extension-grants";
import { recordForEveryTeamOf } from "./activity-actor";
import type { Role } from "../../types/identity";
import { userError } from "../../i18n/user-error";
import { activityText } from "../../i18n/activity-text";

export interface GlobalUserDTO {
  userId: string;
  username: string;
  name: string;
  avatarColor: string;
  avatarUrl: string | null;
  teamCount: number;
  teams: { slug: string; name: string; avatarUrl: string | null }[];
  isInstanceAdmin: boolean;
  isInstanceOwner: boolean;
  suspended: boolean;
  canExposePorts: boolean;
  canMountHostVolumes: boolean;
  canConfigureTraefik: boolean;
  createdAt: string;
}

export interface UserDetailDTO {
  userId: string;
  username: string;
  name: string;
  email: string;
  avatarColor: string;
  avatarUrl: string | null;
  isInstanceAdmin: boolean;
  isInstanceOwner: boolean;
  suspended: boolean;
  canExposePorts: boolean;
  canMountHostVolumes: boolean;
  canConfigureTraefik: boolean;
  twoFactorEnabled: boolean;
  passkeyCount: number;
  createdAt: string;
  // Instance-reach function permissions: the extensions that declare some, and those this person was given.
  extensionGroups: ExtensionPermissionGroup[];
  extensionGrants: string[];
  teams: {
    teamId: string;
    teamName: string;
    teamAvatarUrl: string | null;
    role: Role;
  }[];
}

export async function listAllUsers(): Promise<GlobalUserDTO[]> {
  await requireInstanceAdmin();
  const db = getDb();
  const users = await db
    .select({
      id: usersTable.id,
      username: usersTable.username,
      name: usersTable.name,
      avatarColor: usersTable.avatarColor,
      image: usersTable.image,
      email: usersTable.email,
      isInstanceAdmin: usersTable.isInstanceAdmin,
      suspended: usersTable.suspended,
      canExposePorts: usersTable.canExposePorts,
      canMountHostVolumes: usersTable.canMountHostVolumes,
      canConfigureTraefik: usersTable.canConfigureTraefik,
      createdAt: usersTable.createdAt,
    })
    .from(usersTable)
    .orderBy(usersTable.createdAt);
  const memberOf = await db
    .select({
      userId: membershipsTable.userId,
      slug: teamsTable.slug,
      name: teamsTable.name,
      image: teamsTable.image,
    })
    .from(membershipsTable)
    .innerJoin(teamsTable, eq(teamsTable.id, membershipsTable.teamId));
  const teamsByUser = new Map<string, GlobalUserDTO["teams"]>();
  for (const m of memberOf)
    teamsByUser.set(m.userId, [
      ...(teamsByUser.get(m.userId) ?? []),
      { slug: m.slug, name: m.name, avatarUrl: teamAvatarUrl(m.image) },
    ]);
  const ownerUserId = await instanceOwnerUserId();
  return users.map((u) => ({
    userId: u.id,
    username: u.username,
    name: u.name,
    avatarColor: u.avatarColor,
    avatarUrl: avatarUrlFor(u),
    teamCount: teamsByUser.get(u.id)?.length ?? 0,
    teams: teamsByUser.get(u.id) ?? [],
    isInstanceAdmin: u.isInstanceAdmin ?? false,
    isInstanceOwner: u.id === ownerUserId,
    suspended: u.suspended ?? false,
    canExposePorts: u.canExposePorts ?? false,
    canMountHostVolumes: u.canMountHostVolumes ?? false,
    canConfigureTraefik: u.canConfigureTraefik ?? false,
    createdAt: u.createdAt,
  }));
}

export async function getUserDetail(userId: string): Promise<UserDetailDTO> {
  await requireInstanceAdmin();
  const db = getDb();
  const urows = await db
    .select({
      id: usersTable.id,
      username: usersTable.username,
      name: usersTable.name,
      email: usersTable.email,
      avatarColor: usersTable.avatarColor,
      image: usersTable.image,
      isInstanceAdmin: usersTable.isInstanceAdmin,
      suspended: usersTable.suspended,
      canExposePorts: usersTable.canExposePorts,
      canMountHostVolumes: usersTable.canMountHostVolumes,
      canConfigureTraefik: usersTable.canConfigureTraefik,
      twoFactorEnabled: usersTable.twoFactorEnabled,
      createdAt: usersTable.createdAt,
    })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  const u = urows[0];
  if (!u) throw userError("account.userNotFound");
  const passkeyRows = await db
    .select({ id: passkeyTable.id })
    .from(passkeyTable)
    .where(eq(passkeyTable.userId, userId));
  const teamRows = await db
    .select({
      teamId: membershipsTable.teamId,
      teamName: teamsTable.name,
      teamImage: teamsTable.image,
      role: membershipsTable.role,
    })
    .from(membershipsTable)
    .innerJoin(teamsTable, eq(teamsTable.id, membershipsTable.teamId))
    .where(eq(membershipsTable.userId, userId));
  return {
    userId: u.id,
    username: u.username,
    name: u.name,
    email: u.email,
    avatarColor: u.avatarColor,
    avatarUrl: avatarUrlFor(u),
    isInstanceAdmin: u.isInstanceAdmin ?? false,
    isInstanceOwner: u.id === (await instanceOwnerUserId()),
    suspended: u.suspended ?? false,
    canExposePorts: u.canExposePorts ?? false,
    canMountHostVolumes: u.canMountHostVolumes ?? false,
    canConfigureTraefik: u.canConfigureTraefik ?? false,
    twoFactorEnabled: u.twoFactorEnabled ?? false,
    passkeyCount: passkeyRows.length,
    createdAt: u.createdAt,
    extensionGroups: await instancePermissionGroups(currentLocale()),
    extensionGrants: await userInstanceGrants(userId),
    teams: teamRows.map((t) => ({
      teamId: t.teamId,
      teamName: t.teamName ?? "(unknown)",
      teamAvatarUrl: teamAvatarUrl(t.teamImage),
      role: t.role as Role,
    })),
  };
}

async function assertOwnerRowEditable(
  userId: string,
  actingUserId: string,
): Promise<void> {
  const ownerUserId = await instanceOwnerUserId();
  if (
    ownerUserId !== null &&
    userId === ownerUserId &&
    actingUserId !== ownerUserId
  )
    throw userError("members.users.ownerOnly");
}

export async function updateUserAdmin(input: {
  userId: string;
  isInstanceAdmin: boolean;
  suspended: boolean;
  canExposePorts: boolean;
  canMountHostVolumes: boolean;
  canConfigureTraefik?: boolean;
  // Left out: the grants stay as they are.
  extensionGrants?: string[];
  newPassword?: string;
}): Promise<void> {
  const { userId: actingUserId } = await requireInstanceAdmin();
  const newPassword = input.newPassword?.trim() ? input.newPassword : null;
  if (newPassword && input.userId === actingUserId)
    throw userError("members.users.ownPassword");
  if (newPassword) {
    assertPasswordPolicy(newPassword);
    await assertPasswordNotPwned(newPassword);
  }

  await getDb().transaction(async (tx) => {
    const target = (
      await tx
        .select({ id: usersTable.id })
        .from(usersTable)
        .where(eq(usersTable.id, input.userId))
        .for("update")
        .limit(1)
    )[0];
    if (!target) throw userError("account.userNotFound");

    // Read under the same transaction as the writes it vetoes, so a concurrent transferInstanceOwner cannot slip between.
    const ownerUserId = await instanceOwnerUserId(tx);

    if (
      ownerUserId !== null &&
      input.userId === ownerUserId &&
      actingUserId !== ownerUserId
    )
      throw userError("members.users.ownerOnly");

    if (input.userId === ownerUserId && !input.isInstanceAdmin)
      throw userError("members.users.ownerIsAdmin");

    if (input.userId === actingUserId && input.suspended)
      throw userError("members.users.suspendSelf");

    const candidates = await tx
      .select({
        id: usersTable.id,
        isInstanceAdmin: usersTable.isInstanceAdmin,
        suspended: usersTable.suspended,
      })
      .from(usersTable)
      .where(
        or(
          eq(usersTable.isInstanceAdmin, true),
          eq(usersTable.id, input.userId),
        ),
      )
      .for("update");
    const activeAdminsAfter = candidates.filter((x) => {
      const isAdmin =
        x.id === target.id
          ? input.isInstanceAdmin
          : (x.isInstanceAdmin ?? false);
      const isSuspended =
        x.id === target.id ? input.suspended : (x.suspended ?? false);
      return isAdmin && !isSuspended;
    });
    if (activeAdminsAfter.length === 0)
      throw userError("members.users.lastAdmin");

    await tx
      .update(usersTable)
      .set({
        isInstanceAdmin: input.isInstanceAdmin,
        suspended: input.suspended,
        canExposePorts: input.canExposePorts,
        canMountHostVolumes: input.canMountHostVolumes,
        canConfigureTraefik: input.canConfigureTraefik,
      })
      .where(eq(usersTable.id, input.userId));
    if (input.extensionGrants)
      await setUserInstanceGrants(tx, input.userId, input.extensionGrants);
    if (await isStaffUser(input.userId, tx))
      await revokeLinkSessions(tx, input.userId);
    if (newPassword) await setUserPassword(input.userId, newPassword, tx);
  });

  // They no longer control the credential, so every live cookie of theirs has to die with it.
  if (newPassword) await revokeAllSessions(input.userId);
  if (input.suspended) await revokeAllSessions(input.userId);

  const target = (
    await getDb()
      .select({ username: usersTable.username })
      .from(usersTable)
      .where(eq(usersTable.id, input.userId))
      .limit(1)
  )[0]!;
  await recordForEveryTeamOf(
    "member",
    input.userId,
    activityText("members.userUpdated", {
      username: target.username,
      password: newPassword ? "reset" : "kept",
    }),
  );
}

export async function resetUserTwoFactor(userId: string): Promise<void> {
  const { userId: actingUserId } = await requireInstanceAdmin();
  // ponytail: an instance whose ONLY admin loses both their phone and all ten
  // recovery codes has no way back short of the database. Recovery codes are
  // downloadable at enrolment, so a break-glass waits until someone gets stuck.
  if (userId === actingUserId) throw userError("members.users.ownTwoFactor");
  await assertOwnerRowEditable(userId, actingUserId);
  const target = (
    await getDb()
      .select({
        username: usersTable.username,
        enabled: usersTable.twoFactorEnabled,
      })
      .from(usersTable)
      .where(eq(usersTable.id, userId))
      .limit(1)
  )[0];
  if (!target) throw userError("account.userNotFound");
  if (!target.enabled) throw userError("members.users.noTwoFactor");

  await getDb().transaction(async (tx) => {
    await tx
      .update(usersTable)
      .set({ twoFactorEnabled: false })
      .where(eq(usersTable.id, userId));
    await tx.delete(twoFactorTable).where(eq(twoFactorTable.userId, userId));
  });

  await recordForEveryTeamOf(
    "security",
    userId,
    activityText("members.twoFactorReset", { username: target.username }),
  );
}

export async function resetUserPasskeys(userId: string): Promise<void> {
  const { userId: actingUserId } = await requireInstanceAdmin();
  if (userId === actingUserId) throw userError("members.users.ownPasskeys");
  await assertOwnerRowEditable(userId, actingUserId);
  const target = (
    await getDb()
      .select({ username: usersTable.username })
      .from(usersTable)
      .where(eq(usersTable.id, userId))
      .limit(1)
  )[0];
  if (!target) throw userError("account.userNotFound");

  const removed = await getDb()
    .delete(passkeyTable)
    .where(eq(passkeyTable.userId, userId))
    .returning({ id: passkeyTable.id });
  if (removed.length === 0) throw userError("members.users.noPasskeys");

  await recordForEveryTeamOf(
    "security",
    userId,
    activityText("members.passkeysReset", {
      username: target.username,
      count: removed.length,
    }),
  );
}
