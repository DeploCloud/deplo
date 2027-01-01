import "server-only";

import { and, eq, inArray } from "drizzle-orm";
import { getDb, type DbTx } from "../../db/client";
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
import { tellStateChanged } from "../../notify/dispatch";
import { recordActivity } from "../activity";
import { activityText, type ActivityText } from "../../i18n/activity-text";
import { userError } from "../../i18n/user-error";
import {
  backupSweepsForTeam,
  enqueueBackupSweeps,
} from "../teams/backup-sweeps";
import {
  standingPreviewStacks,
  teardownEntries,
  teardownTeamResources,
  type TeardownPlan,
} from "../teams/teardown-plan";
import { enqueueTeardowns } from "../teardown-queue";
import { leftStacksOf } from "../apps/left-stacks";
import { reapplyDatabaseNetwork } from "../databases/environment-move";
import { cancelAgentDeploys } from "../../deploy/agent-deploy-cancel";
import { IN_PROGRESS } from "../deployments/cancel-and-delete";
import { deleteReleasedDns, takeAppDns } from "../dns-providers/provision";
import { loadProviderSecret } from "../dns-providers/tunnels";
import { handOverFolders } from "../node-access/grants";
import { teamFounderUserId } from "../members/roster";
import { crownMember } from "../teams/ownership";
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
import { healCriticalCapabilities, mostSeniorMember } from "./team-succession";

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

  const dnsSecrets = await dnsProviderSecrets(userId);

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
    gone,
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
      ? await standingPreviewStacks(
          inArray(appPreviewsTable.appId, doomedAppIds),
          tx,
        )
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
    const { handed, crowned } = await handOverTeams(
      tx,
      teams.filter((t) => !deletedTeamIds.includes(t.teamId)),
      userId,
      actingUserId,
    );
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
      gone: { teams: deletedTeamIds, apps: [...looseApps.keys()] },
    };
  });

  for (const id of gone.teams) tellStateChanged(id);
  for (const id of gone.apps) tellStateChanged(null, id);

  // A build still going would start its App after the teardown, with no screen left to stop it.
  for (const d of building) void cancelAgentDeploys(d.id);
  teardownTeamResources(plan, "user-delete");
  void deleteReleasedDns(heldDns, dnsSecrets).catch(() => null);
  // Out of their Environment, onto their team's network.
  void reapplyDatabaseNetwork(movedDbs.map((d) => d.id));

  await recordAccountDeleted(result.username, actor.username, {
    kept,
    crowned,
    handed,
    healed,
  });
  return result;
}

// Their own Cloudflare connections go with the account, and with them the token that removes the records.
async function dnsProviderSecrets(userId: string) {
  return new Map(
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
}

/** The teams that stay: a founder's passes on, and so do the folders owned there. */
async function handOverTeams(
  tx: DbTx,
  teams: TeamShape[],
  leavingUserId: string,
  actingUserId: string,
): Promise<{ handed: Map<string, number>; crowned: Map<string, string> }> {
  const handed = new Map<string, number>();
  const crowned = new Map<string, string>();
  for (const t of teams) {
    if (t.isFounder) {
      const next = await mostSeniorMember(tx, t.teamId, leavingUserId);
      if (next) {
        await crownMember(tx, t.teamId, next);
        crowned.set(t.teamId, next.username);
      }
    }
    const founder = await teamFounderUserId(tx, t.teamId);
    const heir = founder && founder !== leavingUserId ? founder : actingUserId;
    const n = await handOverFolders(tx, leavingUserId, t.teamId, heir);
    if (n > 0) handed.set(t.teamId, n);
  }
  return { handed, crowned };
}

// One entry per team it concerns, naming nothing from another team.
async function recordAccountDeleted(
  username: string,
  actor: string,
  {
    kept,
    crowned,
    handed,
    healed,
  }: {
    kept: string[];
    crowned: Map<string, string>;
    handed: Map<string, number>;
    healed: string[];
  },
): Promise<void> {
  for (const teamId of kept) {
    const note = (text: ActivityText) =>
      recordActivity("member", text, actor, null, teamId);
    await note(activityText("members.accountDeleted", { username }));
    const next = crowned.get(teamId);
    if (next)
      await recordActivity(
        "member",
        activityText("teams.ownershipTransferred", {
          username: next,
        }),
        actor,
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
}
