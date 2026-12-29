import "server-only";

import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";

import { getDb } from "../../db/client";
import {
  memberships as membershipsTable,
  teamRoles as teamRolesTable,
  teamRoleCapabilities as teamRoleCapabilitiesTable,
} from "../../db/schema/control-plane/access-control";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import { newId, nowIso } from "../../ids";
import { recordActivity } from "../activity";
import { requirePersonCapability } from "../../membership";
import {
  BUILTIN_ROLE_KEYS,
  ROLE_DEFAULTS,
  capabilitiesForRole,
  sameCapabilities,
} from "../../membership-shared";
import { memberScopeFor } from "../node-access/scope";
import { type Capability, type Role } from "../../types/identity";
import { actorName, assertNameFree, roleInTeam, type Db } from "./role-guards";
import {
  assertTeamAdminCoverage,
  capabilitiesByMembership,
  effectiveRoleCapabilities,
  lockTeamMemberships,
  syncMembersOfRole,
  withinActor,
} from "./member-capabilities";
import { writeRoleScope } from "./scope";
import {
  assertLiftWithinActor,
  builtinExtensionDefaults,
  capabilityRow,
  syncExtensionGrants,
  writeRoleExtensionPermissions,
} from "./extension-grants";
import { userError } from "../../i18n/user-error";
import { activityText } from "../../i18n/activity-text";

export async function ensureTeamRoles(
  db: Db,
  teamId: string,
): Promise<Map<Role, string>> {
  const present = await db
    .select({ id: teamRolesTable.id, builtinKey: teamRolesTable.builtinKey })
    .from(teamRolesTable)
    .where(
      and(
        eq(teamRolesTable.teamId, teamId),
        isNotNull(teamRolesTable.builtinKey),
      ),
    );
  const byKey = new Map<Role, string>(
    present.map((r) => [r.builtinKey as Role, r.id]),
  );
  if (present.length === 0) {
    const [team] = await db
      .select({ id: teamsTable.id })
      .from(teamsTable)
      .where(eq(teamsTable.id, teamId))
      .limit(1);
    if (!team) throw userError("teams.notFound");
  }

  for (const key of BUILTIN_ROLE_KEYS) {
    if (byKey.has(key)) continue;
    const id = newId("role");
    // A concurrent first read of the same team races us; the partial unique index on (team_id, builtin_key) decides.
    const inserted = await db
      .insert(teamRolesTable)
      .values({
        id,
        teamId,
        builtinKey: key,
        name: ROLE_DEFAULTS[key].name,
        description: ROLE_DEFAULTS[key].description,
        createdAt: nowIso(),
      })
      .onConflictDoNothing()
      .returning({ id: teamRolesTable.id });
    if (inserted.length === 0) continue;
    await db
      .insert(teamRoleCapabilitiesTable)
      .values(
        [
          ...capabilitiesForRole(key),
          ...(await builtinExtensionDefaults(db, key)),
        ].map((c) => ({ roleId: id, capability: c })),
      );
    byKey.set(key, id);
  }

  await adoptMatchingMemberships(db, teamId, byKey);
  return byKey;
}

async function adoptMatchingMemberships(
  db: Db,
  teamId: string,
  byKey: Map<Role, string>,
): Promise<void> {
  const rows = await db
    .select({ id: membershipsTable.id, role: membershipsTable.role })
    .from(membershipsTable)
    .where(
      and(eq(membershipsTable.teamId, teamId), isNull(membershipsTable.roleId)),
    );
  if (rows.length === 0) return;
  const roleIds = [...byKey.values()];
  const roleCapRows = roleIds.length
    ? await db
        .select({
          roleId: teamRoleCapabilitiesTable.roleId,
          capability: teamRoleCapabilitiesTable.capability,
        })
        .from(teamRoleCapabilitiesTable)
        .where(inArray(teamRoleCapabilitiesTable.roleId, roleIds))
    : [];
  const capsByRole = new Map<string, Capability[]>();
  for (const r of roleCapRows) {
    const list = capsByRole.get(r.roleId) ?? [];
    list.push(r.capability as Capability);
    capsByRole.set(r.roleId, list);
  }
  // A scoped role would narrow the member to its scope, however equal the sets.
  const scopedRoles = new Set(
    roleIds.length
      ? (
          await db
            .select({ id: teamRolesTable.id, scoped: teamRolesTable.scoped })
            .from(teamRolesTable)
            .where(inArray(teamRolesTable.id, roleIds))
        )
          .filter((r) => r.scoped)
          .map((r) => r.id)
      : [],
  );
  const caps = await capabilitiesByMembership(
    db,
    rows.map((r) => r.id),
  );
  const adoptions = rows.flatMap((m) => {
    const targetId = byKey.get(m.role as Role);
    return targetId &&
      !scopedRoles.has(targetId) &&
      sameCapabilities(
        caps.get(m.id) ?? [],
        effectiveRoleCapabilities(capsByRole.get(targetId) ?? [], false),
      )
      ? [{ id: m.id, roleId: targetId }]
      : [];
  });
  if (adoptions.length === 0) return;
  // An adopted member holds the role's function permissions too, written with the adoption or not at all.
  await db.transaction(async (tx) => {
    for (const a of adoptions)
      await tx
        .update(membershipsTable)
        .set({ roleId: a.roleId })
        .where(eq(membershipsTable.id, a.id));
    await syncExtensionGrants(tx, {
      membershipIds: adoptions.map((a) => a.id),
    });
  });
}

export async function resetRole(id: string): Promise<void> {
  const { teamId, userId, membership } =
    await requirePersonCapability("manage_roles");
  if (await memberScopeFor(userId, teamId))
    throw userError("members.roles.scopeReset");
  // The Owner role is locked, so what a manifest keeps from owners nobody above the role could ever give back.
  const actor = membership.role === "owner" ? null : { userId, teamId };
  let name = "";
  await getDb().transaction(async (tx) => {
    const role = await roleInTeam(tx, teamId, id);
    const key = role.builtinKey as Role | null;
    if (!key) throw userError("members.roles.customReset");
    const defaults = ROLE_DEFAULTS[key];
    name = defaults.name;
    const capabilities = withinActor(capabilitiesForRole(key), membership);
    await assertNameFree(tx, teamId, defaults.name, role.id);
    const administered = await lockTeamMemberships(tx, teamId);
    await tx
      .update(teamRolesTable)
      .set({
        name: defaults.name,
        description: defaults.description,
        requireTwoFactor: false,
        scoped: false,
      })
      .where(
        and(eq(teamRolesTable.id, role.id), eq(teamRolesTable.teamId, teamId)),
      );
    await writeRoleScope(tx, role.id, null);
    await tx
      .delete(teamRoleCapabilitiesTable)
      .where(and(eq(teamRoleCapabilitiesTable.roleId, role.id), capabilityRow));
    await tx
      .insert(teamRoleCapabilitiesTable)
      .values(capabilities.map((c) => ({ roleId: role.id, capability: c })));
    await writeRoleExtensionPermissions(
      tx,
      role.id,
      await builtinExtensionDefaults(tx, key),
      actor,
    );
    if (role.scoped) await assertLiftWithinActor(tx, role.id, membership);
    await syncMembersOfRole(tx, teamId, role.id, capabilities, false);
    await assertTeamAdminCoverage(tx, teamId, administered);
  });
  await recordActivity(
    "member",
    activityText("roles.reset", { name }),
    await actorName(),
    null,
    teamId,
    "member_access_changed",
  );
}
