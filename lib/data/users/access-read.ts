import "server-only";

import { and, asc, eq, inArray } from "drizzle-orm";
import { getDb } from "../../db/client";
import {
  memberships as membershipsTable,
  membershipCapabilities as membershipCapabilitiesTable,
  teamRoles as teamRolesTable,
} from "../../db/schema/control-plane/access-control";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import {
  requirePersonCapability,
  requireInstanceAdmin,
} from "../../membership";
import { withView } from "../node-access/resolve";
import type { Capability } from "../../types/identity";
import { type AccessNodeGrant, nodeGrantsFor } from "./node-grants";
import { currentLocale } from "../../i18n/request-locale";
import { roleText } from "../../i18n/role-text";

export interface UserTeamAccessDTO {
  teamId: string;
  teamName: string;
  roleId: string | null;
  roleName: string | null;
  rank: string;
  granular: boolean;
  baseCapabilities: Capability[];
  // The function permissions (ext.*) the member holds, from their role or their own set.
  extensionPermissions: string[];
  customCapabilities: boolean;
  nodes: AccessNodeGrant[];
  isFounder: boolean;
}

export async function listUserAccess(
  userId: string,
): Promise<UserTeamAccessDTO[]> {
  await requireInstanceAdmin();
  return loadUserAccess(userId);
}

export async function loadUserAccess(
  userId: string,
  teamId?: string,
): Promise<UserTeamAccessDTO[]> {
  const db = getDb();

  const rows = await db
    .select({
      membershipId: membershipsTable.id,
      teamId: membershipsTable.teamId,
      teamName: teamsTable.name,
      founderUserId: teamsTable.founderUserId,
      rank: membershipsTable.role,
      roleId: membershipsTable.roleId,
      roleName: teamRolesTable.name,
      granular: membershipsTable.granular,
      customCapabilities: membershipsTable.customCapabilities,
    })
    .from(membershipsTable)
    .innerJoin(teamsTable, eq(teamsTable.id, membershipsTable.teamId))
    .leftJoin(teamRolesTable, eq(teamRolesTable.id, membershipsTable.roleId))
    .where(
      teamId
        ? and(
            eq(membershipsTable.userId, userId),
            eq(membershipsTable.teamId, teamId),
          )
        : eq(membershipsTable.userId, userId),
    )
    .orderBy(asc(teamsTable.createdAt));
  if (rows.length === 0) return [];

  const capRows = await db
    .select({
      membershipId: membershipCapabilitiesTable.membershipId,
      capability: membershipCapabilitiesTable.capability,
    })
    .from(membershipCapabilitiesTable)
    .where(
      inArray(
        membershipCapabilitiesTable.membershipId,
        rows.map((r) => r.membershipId),
      ),
    );
  const capsByMembership = new Map<string, Capability[]>();
  const extByMembership = new Map<string, string[]>();
  for (const c of capRows) {
    if (c.capability.startsWith("ext.")) {
      extByMembership.set(c.membershipId, [
        ...(extByMembership.get(c.membershipId) ?? []),
        c.capability,
      ]);
      continue;
    }
    const list = capsByMembership.get(c.membershipId) ?? [];
    list.push(c.capability as Capability);
    capsByMembership.set(c.membershipId, list);
  }

  const nodes = await nodeGrantsFor(userId);
  const locale = currentLocale();

  return rows.map((r) => ({
    teamId: r.teamId,
    teamName: r.teamName,
    roleId: r.roleId ?? null,
    roleName: r.roleName && roleText(locale, "name", r.roleName),
    rank: r.rank,
    granular: r.granular,
    customCapabilities: r.customCapabilities,
    baseCapabilities: withView(capsByMembership.get(r.membershipId) ?? []),
    extensionPermissions: extByMembership.get(r.membershipId) ?? [],
    nodes: nodes.get(r.teamId) ?? [],
    isFounder: r.founderUserId === userId,
  }));
}

export async function getMemberAccess(
  userId: string,
): Promise<UserTeamAccessDTO | null> {
  const { teamId } = await requirePersonCapability("manage_members");
  return (await loadUserAccess(userId, teamId))[0] ?? null;
}
