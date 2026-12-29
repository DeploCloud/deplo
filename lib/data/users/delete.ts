import "server-only";

import {
  and,
  count,
  desc,
  eq,
  inArray,
  isNull,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { getDb, type DbTx } from "../../db/client";
import {
  memberships as membershipsTable,
  membershipCapabilities as membershipCapabilitiesTable,
  teamRoles as teamRolesTable,
} from "../../db/schema/control-plane/access-control";
import { apiTokens as apiTokensTable } from "../../db/schema/control-plane/api-tokens";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import {
  appPreviews as appPreviewsTable,
  deployments as deploymentsTable,
} from "../../db/schema/control-plane/deployments";
import { dnsProviders } from "../../db/schema/control-plane/dns-providers";
import {
  teams as teamsTable,
  users as usersTable,
} from "../../db/schema/control-plane/identity";
import {
  environments as environmentsTable,
  folders as foldersTable,
  projects as projectsTable,
} from "../../db/schema/control-plane/projects";
import { getCurrentUser } from "../../auth/current-user";
import { requireInstanceAdmin } from "../../membership";
import { recordActivity } from "../activity";
import { activityText, type ActivityText } from "../../i18n/activity-text";
import { userError, type UserError } from "../../i18n/user-error";
import { instanceOwnerUserId } from "../instance-owner";
import {
  backupSweepsForTeam,
  enqueueBackupSweeps,
  teardownEntries,
  teardownTeamResources,
  type TeardownPlan,
} from "../teams/delete";
import { enqueueTeardowns } from "../teardown-queue";
import { leftStacksOf } from "../apps/left-stacks";
import { reapplyDatabaseNetwork } from "../databases/environment-move";
import { cancelAgentDeploys } from "../../deploy/agent-deploy";
import { IN_PROGRESS } from "../deployments/cancel-and-delete";
import { deleteReleasedDns, takeAppDns } from "../dns-providers/provision";
import { loadProviderSecret } from "../dns-providers/tunnels";
import { handOverFolders } from "../node-access/grants";
import type { Capability } from "../../types/identity";
import { teamFounderUserId } from "../members/roster";
import { crownMember } from "../teams/ownership";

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

interface DeleteUserOptions {
  deleteCreatedApps: boolean;
  deleteOwnedWorkspaces: boolean;
  deleteFoundedTeams: boolean;
}

export interface DeleteUserResult {
  username: string;
  teamsDeleted: number;
  appsDeleted: number;
  databasesDeleted: number;
}

const CRITICAL_CAPABILITIES: Capability[] = [
  "manage_members",
  "manage_roles",
  "manage_team",
];

interface TeamShape {
  teamId: string;
  name: string;
  slug: string;
  memberCount: number;
  isMember: boolean;
  isFounder: boolean;
}

async function teamsAroundUser(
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

function isSoloTeam(t: TeamShape): boolean {
  return t.isMember && t.memberCount <= 1;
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

async function blockedReasonFor(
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

async function ownedFolderIds(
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

async function ownedProjectIds(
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

async function createdAppRows(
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

async function appsInWorkspaces(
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

async function vacatedTeamNames(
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
async function mostSeniorMember(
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

export async function deleteUser(
  userId: string,
  options: DeleteUserOptions,
): Promise<DeleteUserResult> {
  const { userId: actingUserId } = await requireInstanceAdmin();
  const actor = (await getCurrentUser())!;
  const doomsTeam = (t: TeamShape) =>
    isSoloTeam(t) || (options.deleteFoundedTeams && t.isFounder);
  // Read outside the transaction (pglite has one connection); a team the delete spares drops its entry below.
  const backups = new Map(
    await Promise.all(
      (await teamsAroundUser(getDb(), userId))
        .filter(doomsTeam)
        .map(
          async (t) => [t.teamId, await backupSweepsForTeam(t.teamId)] as const,
        ),
    ),
  );

  // Their own Cloudflare connections go with the account, and with them the token that removes the records.
  const dnsSecrets = new Map(
    await Promise.all(
      (
        await getDb()
          .select({ id: dnsProviders.id })
          .from(dnsProviders)
          .where(eq(dnsProviders.userId, userId))
      ).map(
        async (p) =>
          [p.id, await loadProviderSecret(p.id).catch(() => null)] as const,
      ),
    ),
  );

  const {
    result,
    plan,
    healed,
    handed,
    crowned,
    kept,
    building,
    heldDns,
    movedDbs,
  } = await getDb().transaction(async (tx) => {
    const target = (
      await tx
        .select({ id: usersTable.id, username: usersTable.username })
        .from(usersTable)
        .where(eq(usersTable.id, userId))
        .for("update")
        .limit(1)
    )[0];
    if (!target) throw userError("account.userNotFound");

    const blocked = await blockedReasonFor(userId, actingUserId, tx);
    if (blocked) throw blocked;

    const teams = await teamsAroundUser(tx, userId);
    const teamsToDelete = teams.filter(doomsTeam);
    const deletedTeamIds = teamsToDelete.map((t) => t.teamId);
    const survivingTeamIds = teams
      .filter((t) => !deletedTeamIds.includes(t.teamId))
      .map((t) => t.teamId);

    const teamApps = deletedTeamIds.length
      ? await tx
          .select({
            id: appsTable.id,
            slug: appsTable.slug,
            serverId: appsTable.serverId,
          })
          .from(appsTable)
          .where(inArray(appsTable.teamId, deletedTeamIds))
      : [];
    const teamDatabases = deletedTeamIds.length
      ? await tx
          .select({
            id: databasesTable.id,
            host: databasesTable.host,
            serverId: databasesTable.serverId,
          })
          .from(databasesTable)
          .where(inArray(databasesTable.teamId, deletedTeamIds))
      : [];

    const ownedFolders = options.deleteOwnedWorkspaces
      ? await ownedFolderIds(tx, userId, survivingTeamIds)
      : [];
    const ownedProjects = options.deleteOwnedWorkspaces
      ? await ownedProjectIds(tx, userId, survivingTeamIds)
      : [];
    const looseApps = new Map<
      string,
      { id: string; slug: string; serverId: string }
    >();
    if (options.deleteCreatedApps)
      for (const a of await createdAppRows(tx, userId, survivingTeamIds))
        looseApps.set(a.id, a);
    for (const a of await appsInWorkspaces(
      tx,
      ownedFolders,
      ownedProjects,
      survivingTeamIds,
    ))
      looseApps.set(a.id, a);

    const doomedAppIds = [...teamApps.map((a) => a.id), ...looseApps.keys()];
    const previewStacks = doomedAppIds.length
      ? (
          await tx
            .select({
              id: appPreviewsTable.id,
              deployKey: appPreviewsTable.deployKey,
              serverId: sql<string>`coalesce(${appPreviewsTable.serverId}, ${appsTable.previewServerId}, ${appsTable.serverId})`,
            })
            .from(appPreviewsTable)
            .innerJoin(appsTable, eq(appsTable.id, appPreviewsTable.appId))
            .where(
              and(
                inArray(appPreviewsTable.appId, doomedAppIds),
                isNull(appPreviewsTable.tornDownAt),
              ),
            )
        ).map((r) => ({
          id: r.id,
          deployKey: r.deployKey,
          serverId: r.serverId,
        }))
      : [];

    const building = doomedAppIds.length
      ? await tx
          .select({ id: deploymentsTable.id })
          .from(deploymentsTable)
          .where(
            and(
              inArray(deploymentsTable.appId, doomedAppIds),
              inArray(deploymentsTable.status, IN_PROGRESS),
            ),
          )
      : [];
    // A savepoint: a failed DNS read never blocks the delete.
    const heldDns = await tx
      .transaction((sp) => takeAppDns(doomedAppIds, sp))
      .catch(() => []);
    const movedDbs = ownedProjects.length
      ? await tx
          .select({ id: databasesTable.id })
          .from(databasesTable)
          .innerJoin(
            environmentsTable,
            eq(databasesTable.environmentId, environmentsTable.id),
          )
          .where(inArray(environmentsTable.projectId, ownedProjects))
      : [];

    const doomedApps = [...teamApps, ...looseApps.values()];
    const plan: TeardownPlan = {
      services: [...doomedApps, ...(await leftStacksOf(doomedApps, tx))],
      previewStacks,
      databases: teamDatabases,
      backupSweeps: deletedTeamIds.flatMap(
        (id) => backups.get(id)?.sweeps ?? [],
      ),
      backupLeftovers: deletedTeamIds.flatMap(
        (id) => backups.get(id)?.leftovers ?? [],
      ),
    };
    // Queued with the delete: a restart after the commit still finds every stack and backup.
    const { previews, stacks, dbs } = teardownEntries(plan);
    await enqueueTeardowns([...previews, ...stacks, ...dbs], tx);
    await enqueueBackupSweeps(plan.backupSweeps ?? [], tx);

    if (looseApps.size > 0)
      await tx
        .delete(appsTable)
        .where(inArray(appsTable.id, [...looseApps.keys()]));
    if (ownedFolders.length > 0)
      await tx
        .delete(foldersTable)
        .where(inArray(foldersTable.id, ownedFolders));
    if (ownedProjects.length > 0)
      await tx
        .delete(projectsTable)
        .where(inArray(projectsTable.id, ownedProjects));
    const handed = new Map<string, number>();
    const crowned = new Map<string, string>();
    for (const t of teams) {
      if (deletedTeamIds.includes(t.teamId)) continue;
      if (t.isFounder) {
        const next = await mostSeniorMember(tx, t.teamId, userId);
        if (next) {
          await crownMember(tx, t.teamId, next);
          crowned.set(t.teamId, next.username);
        }
      }
      const founder = await teamFounderUserId(tx, t.teamId);
      const heir = founder && founder !== userId ? founder : actingUserId;
      const n = await handOverFolders(tx, userId, t.teamId, heir);
      if (n > 0) handed.set(t.teamId, n);
    }
    if (deletedTeamIds.length > 0)
      await tx.delete(teamsTable).where(inArray(teamsTable.id, deletedTeamIds));
    await tx.delete(usersTable).where(eq(usersTable.id, userId));

    const healed = await healCriticalCapabilities(tx, survivingTeamIds, userId);

    return {
      handed,
      crowned,
      healed,
      kept: survivingTeamIds,
      result: {
        username: target.username,
        teamsDeleted: deletedTeamIds.length,
        appsDeleted: teamApps.length + looseApps.size,
        databasesDeleted: teamDatabases.length,
      },
      plan,
      building,
      heldDns,
      movedDbs,
    };
  });

  // A build still going would start its App after the teardown, with no screen left to stop it.
  for (const d of building) void cancelAgentDeploys(d.id);
  teardownTeamResources(plan, "user-delete");
  void deleteReleasedDns(heldDns, dnsSecrets).catch(() => null);
  // Out of their Environment, onto their team's network.
  void reapplyDatabaseNetwork(movedDbs.map((d) => d.id));

  // One entry per team it concerns, naming nothing from another team.
  const { username } = result;
  for (const teamId of kept) {
    const note = (text: ActivityText) =>
      recordActivity("member", text, actor.username, null, teamId);
    await note(activityText("members.accountDeleted", { username }));
    const next = crowned.get(teamId);
    if (next)
      await recordActivity(
        "member",
        activityText("teams.ownershipTransferred", {
          username: next,
        }),
        actor.username,
        null,
        teamId,
        "team_ownership_changed",
      );
    const n = handed.get(teamId);
    if (n)
      await note(
        activityText("members.foldersInherited", { count: n, username }),
      );
    if (healed.includes(teamId))
      await note(activityText("members.managementPassed", { username }));
  }
  return result;
}

async function healCriticalCapabilities(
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
