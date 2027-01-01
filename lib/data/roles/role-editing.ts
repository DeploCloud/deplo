import "server-only";

import { and, count, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import {
  memberships as membershipsTable,
  teamRoles as teamRolesTable,
  teamRoleCapabilities as teamRoleCapabilitiesTable,
} from "../../db/schema/control-plane/access-control";
import { newId, nowIso } from "../../ids";
import { recordActivity } from "../activity";
import { requirePersonCapability } from "../../membership";
import { type Capability, type Role } from "../../types/identity";
import {
  actorName,
  assertActorCanMandateTwoFactor,
  assertNameFree,
  cleanDescription,
  cleanRoleName,
  roleInTeam,
} from "./role-guards";
import {
  assertTeamAdminCoverage,
  effectiveRoleCapabilities,
  lockTeamMemberships,
  syncMembersOfRole,
  withinActor,
} from "./member-capabilities";
import { ensureTeamRoles } from "./builtin-roles";
import {
  assertLiftWithinActor,
  capabilityRow,
  writeRoleExtensionPermissions,
} from "./extension-grants";
import { type TeamRoleDTO } from "./role-list";
import {
  loadRoleScopes,
  reachesFurther,
  resolveRoleScope,
  writeRoleScope,
  type RoleScopeInput,
} from "./scope";
import { userError } from "../../i18n/user-error";
import { activityText } from "../../i18n/activity-text";
import { storedRoleText } from "../../i18n/role-text";

export async function createRole(input: {
  name: string;
  description?: string | null;
  capabilities?: Capability[];
  extensionPermissions?: string[];
  requireTwoFactor?: boolean;
  scope?: RoleScopeInput | null;
}): Promise<TeamRoleDTO> {
  const { teamId, userId, membership } =
    await requirePersonCapability("manage_roles");
  const name = cleanRoleName(input.name);
  const description = cleanDescription(input.description);
  const capabilities = withinActor(input.capabilities, membership);
  const requireTwoFactor = input.requireTwoFactor ?? false;
  const scope = await resolveRoleScope(teamId, userId, input.scope ?? null);
  const db = getDb();
  await ensureTeamRoles(db, teamId);

  const id = newId("role");
  const createdAt = nowIso();
  await db.transaction(async (tx) => {
    await assertNameFree(tx, teamId, name, null);
    await tx.insert(teamRolesTable).values({
      id,
      teamId,
      builtinKey: null,
      name,
      description,
      requireTwoFactor,
      scoped: scope !== null,
      createdAt,
    });
    await tx
      .insert(teamRoleCapabilitiesTable)
      .values(capabilities.map((c) => ({ roleId: id, capability: c })));
    await writeRoleExtensionPermissions(
      tx,
      id,
      input.extensionPermissions ?? [],
      { userId, teamId },
    );
    await writeRoleScope(tx, id, scope);
  });
  await recordActivity(
    "member",
    activityText("roles.created", { name }),
    await actorName(),
    null,
    teamId,
  );
  return {
    id,
    name,
    description,
    builtinKey: null,
    capabilities,
    extensionPermissions: [...new Set(input.extensionPermissions ?? [])],
    requireTwoFactor,
    memberCount: 0,
    modified: false,
    locked: false,
    scope,
    createdAt,
  };
}

export async function updateRole(input: {
  id: string;
  name: string;
  description?: string | null;
  capabilities?: Capability[];
  extensionPermissions?: string[];
  requireTwoFactor?: boolean;
  scope?: RoleScopeInput | null;
}): Promise<void> {
  const { teamId, userId, membership } =
    await requirePersonCapability("manage_roles");
  const current = await roleInTeam(getDb(), teamId, input.id);
  const key = current.builtinKey as Role | null;
  const sentName = cleanRoleName(input.name);
  const name = key ? storedRoleText(key, "name", sentName) : sentName;
  const sentDescription =
    input.description === undefined
      ? current.description
      : cleanDescription(input.description);
  const description =
    key && sentDescription
      ? storedRoleText(key, "description", sentDescription)
      : sentDescription;
  const capabilities =
    input.capabilities === undefined
      ? undefined
      : withinActor(input.capabilities, membership);
  const requireTwoFactor = input.requireTwoFactor ?? current.requireTwoFactor;
  if (requireTwoFactor) await assertActorCanMandateTwoFactor(userId, input.id);
  const scope =
    input.scope === undefined
      ? undefined
      : await resolveRoleScope(teamId, userId, input.scope);

  await getDb().transaction(async (tx) => {
    const role = await roleInTeam(tx, teamId, input.id);
    if (role.builtinKey === "owner")
      throw userError("members.roles.ownerLocked");
    await assertNameFree(tx, teamId, name, role.id);
    const administered = await lockTeamMemberships(tx, teamId);
    const scoped = scope === undefined ? role.scoped : scope !== null;
    await tx
      .update(teamRolesTable)
      .set({ name, description, requireTwoFactor, scoped })
      .where(
        and(eq(teamRolesTable.id, role.id), eq(teamRolesTable.teamId, teamId)),
      );
    const reachBefore = (await loadRoleScopes(tx, [role.id])).get(role.id);
    if (scope !== undefined) await writeRoleScope(tx, role.id, scope);
    const authored =
      capabilities ??
      (
        await tx
          .select({ capability: teamRoleCapabilitiesTable.capability })
          .from(teamRoleCapabilitiesTable)
          .where(eq(teamRoleCapabilitiesTable.roleId, role.id))
      ).map((r) => r.capability as Capability);
    // Un-scoping hands holders the whole authored set, so it is bounded like every other widening.
    if (role.scoped && !scoped) withinActor(authored, membership);
    if (role.scoped && scope && reachesFurther(scope, reachBefore))
      withinActor(effectiveRoleCapabilities(authored, true), membership);
    if (capabilities !== undefined) {
      await tx
        .delete(teamRoleCapabilitiesTable)
        .where(
          and(eq(teamRoleCapabilitiesTable.roleId, role.id), capabilityRow),
        );
      await tx
        .insert(teamRoleCapabilitiesTable)
        .values(capabilities.map((c) => ({ roleId: role.id, capability: c })));
    }
    if (input.extensionPermissions !== undefined)
      await writeRoleExtensionPermissions(
        tx,
        role.id,
        input.extensionPermissions,
        { userId, teamId },
      );
    if (role.scoped && !scoped)
      await assertLiftWithinActor(tx, role.id, membership);
    await syncMembersOfRole(tx, teamId, role.id, authored, scoped);
    // After the sync: scoping a role clamps its team-wide capabilities away, so a reach change can lose the last administrator.
    await assertTeamAdminCoverage(tx, teamId, administered);
  });
  await recordActivity(
    "member",
    activityText("roles.updated", { name }),
    await actorName(),
    null,
    teamId,
    "member_access_changed",
  );
}

export async function deleteRole(id: string): Promise<void> {
  const { teamId } = await requirePersonCapability("manage_roles");
  let name = "";
  await getDb().transaction(async (tx) => {
    const role = await roleInTeam(tx, teamId, id);
    if (role.builtinKey) throw userError("members.roles.builtinDelete");
    name = role.name;
    await lockTeamMemberships(tx, teamId);
    const held = await tx
      .select({ n: count() })
      .from(membershipsTable)
      .where(
        and(
          eq(membershipsTable.teamId, teamId),
          eq(membershipsTable.roleId, role.id),
        ),
      );
    const n = Number(held[0]?.n ?? 0);
    if (n > 0)
      throw userError("members.roles.stillHeld", { count: n, role: role.name });
    await tx
      .delete(teamRolesTable)
      .where(
        and(eq(teamRolesTable.id, role.id), eq(teamRolesTable.teamId, teamId)),
      );
  });
  await recordActivity(
    "member",
    activityText("roles.deleted", { name }),
    await actorName(),
    null,
    teamId,
    "member_access_changed",
  );
}
