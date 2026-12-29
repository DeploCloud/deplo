import "server-only";

import { and, desc, eq, isNull, ne, or } from "drizzle-orm";
import { getDb, type DbTx } from "../../db/client";
import {
  memberships as membershipsTable,
  membershipCapabilities as membershipCapabilitiesTable,
  teamRoles as teamRolesTable,
} from "../../db/schema/control-plane/access-control";
import {
  teams as teamsTable,
  users as usersTable,
} from "../../db/schema/control-plane/identity";
import type { Capability } from "../../types/identity";

const CRITICAL_CAPABILITIES: Capability[] = [
  "manage_members",
  "manage_roles",
  "manage_team",
];

export async function vacatedTeamNames(
  db: DbTx | ReturnType<typeof getDb>,
  userId: string,
  teamIds: string[],
): Promise<string[]> {
  if (teamIds.length === 0) return [];
  const names: string[] = [];
  for (const teamId of teamIds) {
    let vacated = false;
    for (const cap of CRITICAL_CAPABILITIES) {
      const holders = await capabilityHolders(db, teamId, cap);
      if (holders.filter((h) => h !== userId).length === 0) vacated = true;
    }
    if (vacated) {
      const team = (
        await db
          .select({ name: teamsTable.name })
          .from(teamsTable)
          .where(eq(teamsTable.id, teamId))
          .limit(1)
      )[0];
      if (team) names.push(team.name);
    }
  }
  return names;
}

async function capabilityHolders(
  db: DbTx | ReturnType<typeof getDb>,
  teamId: string,
  cap: Capability,
): Promise<string[]> {
  const rows = await db
    .select({ userId: membershipsTable.userId })
    .from(membershipsTable)
    .innerJoin(usersTable, eq(usersTable.id, membershipsTable.userId))
    .innerJoin(
      membershipCapabilitiesTable,
      eq(membershipCapabilitiesTable.membershipId, membershipsTable.id),
    )
    .where(
      and(
        eq(membershipsTable.teamId, teamId),
        eq(usersTable.suspended, false),
        eq(membershipCapabilitiesTable.capability, cap),
      ),
    );
  return rows.map((r) => r.userId);
}

// Who the team passes to: the longest-standing owner, else member, never someone suspended or limited to a part of it.
export async function mostSeniorMember(
  tx: DbTx,
  teamId: string,
  leavingUserId: string,
): Promise<{ membershipId: string; userId: string; username: string } | null> {
  const rows = await tx
    .select({
      membershipId: membershipsTable.id,
      userId: usersTable.id,
      username: usersTable.username,
    })
    .from(membershipsTable)
    .innerJoin(usersTable, eq(usersTable.id, membershipsTable.userId))
    .leftJoin(teamRolesTable, eq(teamRolesTable.id, membershipsTable.roleId))
    .where(
      and(
        eq(membershipsTable.teamId, teamId),
        ne(membershipsTable.userId, leavingUserId),
        eq(usersTable.suspended, false),
        eq(membershipsTable.granular, false),
        or(isNull(teamRolesTable.id), eq(teamRolesTable.scoped, false)),
      ),
    )
    .orderBy(
      desc(eq(membershipsTable.role, "owner")),
      membershipsTable.createdAt,
      membershipsTable.id,
    )
    .limit(1);
  return rows[0] ?? null;
}

export async function healCriticalCapabilities(
  tx: DbTx,
  teamIds: string[],
  leavingUserId: string,
): Promise<string[]> {
  const healed: string[] = [];
  for (const teamId of teamIds) {
    const missing: Capability[] = [];
    for (const cap of CRITICAL_CAPABILITIES) {
      const holders = await capabilityHolders(tx, teamId, cap);
      if (holders.length === 0) missing.push(cap);
    }
    if (missing.length === 0) continue;
    const heir = await mostSeniorMember(tx, teamId, leavingUserId);
    if (!heir) continue;
    await tx
      .insert(membershipCapabilitiesTable)
      .values(
        missing.map((c) => ({
          membershipId: heir.membershipId,
          capability: c,
        })),
      )
      .onConflictDoNothing();
    await tx
      .update(membershipsTable)
      .set({ roleId: null })
      .where(eq(membershipsTable.id, heir.membershipId));
    healed.push(teamId);
  }
  return healed;
}
