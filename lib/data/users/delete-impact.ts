import "server-only";

import { count, eq, inArray } from "drizzle-orm";
import { getDb, type DbTx } from "../../db/client";
import { apiTokens as apiTokensTable } from "../../db/schema/control-plane/api-tokens";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { users as usersTable } from "../../db/schema/control-plane/identity";
import { requireInstanceAdmin } from "../../membership";
import { userError } from "../../i18n/user-error";
import {
  appsInWorkspaces,
  blockedReasonFor,
  createdAppRows,
  isSoloTeam,
  ownedFolderIds,
  ownedProjectIds,
  teamsAroundUser,
  type TeamShape,
} from "./delete-scope";
import { vacatedTeamNames } from "./team-succession";

export interface DeleteUserTeamImpact {
  teamId: string;
  name: string;
  appCount: number;
  databaseCount: number;
  otherMemberCount: number;
}

export interface DeleteUserImpact {
  userId: string;
  username: string;
  name: string;
  blockedReason: string | null;
  soloTeams: DeleteUserTeamImpact[];
  foundedTeams: DeleteUserTeamImpact[];
  keptTeams: { teamId: string; name: string }[];
  createdAppCount: number;
  ownedFolderCount: number;
  ownedProjectCount: number;
  ownedAppCount: number;
  tokenCount: number;
  vacatedTeams: string[];
}

async function countsByTeam(
  db: DbTx | ReturnType<typeof getDb>,
  teamIds: string[],
): Promise<{ apps: Map<string, number>; databases: Map<string, number> }> {
  if (teamIds.length === 0) return { apps: new Map(), databases: new Map() };
  const appRows = await db
    .select({ teamId: appsTable.teamId, n: count() })
    .from(appsTable)
    .where(inArray(appsTable.teamId, teamIds))
    .groupBy(appsTable.teamId);
  const dbRows = await db
    .select({ teamId: databasesTable.teamId, n: count() })
    .from(databasesTable)
    .where(inArray(databasesTable.teamId, teamIds))
    .groupBy(databasesTable.teamId);
  return {
    apps: new Map(appRows.map((r) => [r.teamId, Number(r.n)])),
    databases: new Map(dbRows.map((r) => [r.teamId, Number(r.n)])),
  };
}

export async function getDeleteUserImpact(
  userId: string,
): Promise<DeleteUserImpact> {
  const { userId: actingUserId } = await requireInstanceAdmin();
  const db = getDb();
  const target = (
    await db
      .select({
        id: usersTable.id,
        username: usersTable.username,
        name: usersTable.name,
      })
      .from(usersTable)
      .where(eq(usersTable.id, userId))
      .limit(1)
  )[0];
  if (!target) throw userError("account.userNotFound");

  const teams = await teamsAroundUser(db, userId);
  const solo = teams.filter(isSoloTeam);
  const founded = teams.filter((t) => t.isFounder && !isSoloTeam(t));
  const kept = teams.filter((t) => !isSoloTeam(t) && !t.isFounder);
  const { apps, databases } = await countsByTeam(
    db,
    [...solo, ...founded].map((t) => t.teamId),
  );
  const shape = (t: TeamShape): DeleteUserTeamImpact => ({
    teamId: t.teamId,
    name: t.name,
    appCount: apps.get(t.teamId) ?? 0,
    databaseCount: databases.get(t.teamId) ?? 0,
    otherMemberCount: Math.max(0, t.memberCount - (t.isMember ? 1 : 0)),
  });

  const survivingTeamIds = teams
    .filter((t) => !isSoloTeam(t))
    .map((t) => t.teamId);
  const ownedFolders = await ownedFolderIds(db, userId, survivingTeamIds);
  const ownedProjects = await ownedProjectIds(db, userId, survivingTeamIds);

  const tokens = await db
    .select({ n: count() })
    .from(apiTokensTable)
    .where(eq(apiTokensTable.userId, userId));

  return {
    userId: target.id,
    username: target.username,
    name: target.name,
    blockedReason:
      (await blockedReasonFor(userId, actingUserId))?.localized ?? null,
    soloTeams: solo.map(shape),
    foundedTeams: founded.map(shape),
    keptTeams: kept.map((t) => ({ teamId: t.teamId, name: t.name })),
    createdAppCount: (await createdAppRows(db, userId, survivingTeamIds))
      .length,
    ownedFolderCount: ownedFolders.length,
    ownedProjectCount: ownedProjects.length,
    ownedAppCount: (
      await appsInWorkspaces(db, ownedFolders, ownedProjects, survivingTeamIds)
    ).length,
    tokenCount: Number(tokens[0]?.n ?? 0),
    vacatedTeams: await vacatedTeamNames(db, userId, survivingTeamIds),
  };
}
