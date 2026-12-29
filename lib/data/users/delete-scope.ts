import "server-only";

import { and, count, eq, inArray, or } from "drizzle-orm";
import { getDb, type DbTx } from "../../db/client";
import { memberships as membershipsTable } from "../../db/schema/control-plane/access-control";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import {
  folders as foldersTable,
  projects as projectsTable,
} from "../../db/schema/control-plane/projects";
import { userError, type UserError } from "../../i18n/user-error";
import { instanceOwnerUserId } from "../instance-owner";

export interface TeamShape {
  teamId: string;
  name: string;
  slug: string;
  memberCount: number;
  isMember: boolean;
  isFounder: boolean;
}

export async function teamsAroundUser(
  db: DbTx | ReturnType<typeof getDb>,
  userId: string,
): Promise<TeamShape[]> {
  const rows = await db
    .select({
      teamId: teamsTable.id,
      name: teamsTable.name,
      slug: teamsTable.slug,
      founderUserId: teamsTable.founderUserId,
      membershipUserId: membershipsTable.userId,
    })
    .from(teamsTable)
    .leftJoin(
      membershipsTable,
      and(
        eq(membershipsTable.teamId, teamsTable.id),
        eq(membershipsTable.userId, userId),
      ),
    )
    .where(
      or(
        eq(teamsTable.founderUserId, userId),
        eq(membershipsTable.userId, userId),
      ),
    );
  if (rows.length === 0) return [];
  const counts = await db
    .select({ teamId: membershipsTable.teamId, n: count() })
    .from(membershipsTable)
    .where(
      inArray(
        membershipsTable.teamId,
        rows.map((r) => r.teamId),
      ),
    )
    .groupBy(membershipsTable.teamId);
  const byTeam = new Map(counts.map((c) => [c.teamId, Number(c.n)]));
  return rows.map((r) => ({
    teamId: r.teamId,
    name: r.name,
    slug: r.slug,
    memberCount: byTeam.get(r.teamId) ?? 0,
    isMember: r.membershipUserId !== null,
    isFounder: r.founderUserId === userId,
  }));
}

export function isSoloTeam(t: TeamShape): boolean {
  return t.isMember && t.memberCount <= 1;
}

export async function blockedReasonFor(
  userId: string,
  actingUserId: string,
  tx?: DbTx,
): Promise<UserError | null> {
  if (userId === actingUserId) return userError("account.delete.self");
  const owner = await instanceOwnerUserId(tx);
  if (owner !== null && owner === userId)
    return userError("account.delete.instanceOwner");
  return null;
}

export async function ownedFolderIds(
  db: DbTx | ReturnType<typeof getDb>,
  userId: string,
  teamIds: string[],
): Promise<string[]> {
  if (teamIds.length === 0) return [];
  const rows = await db
    .select({ id: foldersTable.id })
    .from(foldersTable)
    .where(
      and(
        eq(foldersTable.ownerUserId, userId),
        inArray(foldersTable.teamId, teamIds),
      ),
    );
  return rows.map((r) => r.id);
}

export async function ownedProjectIds(
  db: DbTx | ReturnType<typeof getDb>,
  userId: string,
  teamIds: string[],
): Promise<string[]> {
  if (teamIds.length === 0) return [];
  const rows = await db
    .select({ id: projectsTable.id })
    .from(projectsTable)
    .where(
      and(
        eq(projectsTable.ownerUserId, userId),
        inArray(projectsTable.teamId, teamIds),
      ),
    );
  return rows.map((r) => r.id);
}

export async function createdAppRows(
  db: DbTx | ReturnType<typeof getDb>,
  userId: string,
  teamIds: string[],
): Promise<{ id: string; slug: string; serverId: string }[]> {
  if (teamIds.length === 0) return [];
  return db
    .select({
      id: appsTable.id,
      slug: appsTable.slug,
      serverId: appsTable.serverId,
    })
    .from(appsTable)
    .where(
      and(
        eq(appsTable.createdByUserId, userId),
        inArray(appsTable.teamId, teamIds),
      ),
    );
}

export async function appsInWorkspaces(
  db: DbTx | ReturnType<typeof getDb>,
  folderIds: string[],
  projectIds: string[],
  teamIds: string[],
): Promise<{ id: string; slug: string; serverId: string }[]> {
  if (teamIds.length === 0) return [];
  if (folderIds.length === 0 && projectIds.length === 0) return [];
  const scopes = [
    folderIds.length > 0 ? inArray(appsTable.folderId, folderIds) : undefined,
    projectIds.length > 0
      ? inArray(appsTable.projectId, projectIds)
      : undefined,
  ].filter((c) => c !== undefined);
  return db
    .select({
      id: appsTable.id,
      slug: appsTable.slug,
      serverId: appsTable.serverId,
    })
    .from(appsTable)
    .where(and(inArray(appsTable.teamId, teamIds), or(...scopes)));
}
