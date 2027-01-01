import "server-only";

import { recordWorkloadTransfer } from "../workload-transfers";
import { cache } from "@/lib/request-cache";
import { and, count, eq, inArray, or, sql } from "drizzle-orm";

import { getDb } from "../../db/client";
import { teamAvatarUrl } from "../../avatar";
import {
  memberships as membershipsTable,
  appGrants as appGrantsTable,
  teamRoleScopeApps,
} from "../../db/schema/control-plane/access-control";
import { activities as activitiesTable } from "../../db/schema/control-plane/activity";
import { apiTokenApps as apiTokenAppsTable } from "../../db/schema/control-plane/api-tokens";
import {
  appEnvironments as appEnvironmentsTable,
  apps as appsTable,
} from "../../db/schema/control-plane/apps";
import {
  backups as backupsTable,
  backupRuns as backupRunsTable,
} from "../../db/schema/control-plane/backups";
import { appStoreUpdates } from "../../db/schema/control-plane/app-store";
import { cronJobs as cronJobsTable } from "../../db/schema/control-plane/crons";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import { teamAppOrder } from "../../db/schema/control-plane/display-order";
import { sharedEnvVarApps as sharedEnvVarAppsTable } from "../../db/schema/control-plane/env-vars";
import { appPreviews as appPreviewsTable } from "../../db/schema/control-plane/deployments";
import {
  suspensionRunning,
  teams as teamsTable,
} from "../../db/schema/control-plane/identity";
import {
  gitConnections as gitConnectionsTable,
  githubApps as githubAppsTable,
  githubInstallation as githubInstallationTable,
} from "../../db/schema/control-plane/integrations";
import {
  environments as environmentsTable,
  folders as foldersTable,
  projects as projectsTable,
} from "../../db/schema/control-plane/projects";
import { getCurrentUser } from "../../auth/current-user";
import { nowIso } from "../../ids";
import { tellStateChanged } from "../../notify/dispatch";
import { recordActivity } from "../activity";
import { deleteSchedules, relinkBackupRuns } from "../backups/target-lookup";
import { databaseUsesInTeam } from "../databases/usage";
import {
  databaseTransferInfo,
  planDatabaseTransfer,
  type DatabaseTransferInfo,
} from "../databases/team-transfer";
import { reapplyNetworkAfterMove } from "../../deploy/build/reroute";
import {
  CLASH_SUBJECT,
  assertNoNameClash,
  withNetworkLock,
} from "../name-clash";
import { composeNamesOnNetwork } from "../../deploy/compose-stack/compose-read";
import { stackName } from "../../deploy/deploy-key";
import { requireAppCapability } from "../node-access";
import { requirePersonMembership } from "../../membership";
import { assertServerAccessibleTx } from "../servers/team-access";
import {
  assertHostnameNotAnotherTeams,
  assertPreviewBaseNotAnotherTeams,
} from "../domains/hostname-claim";
import { rehostTeamNames } from "../ip-pool/team-names";
import { heldOn } from "../ip-pool/binding";
import {
  heldByTeamOn,
  publishedAmong,
  stopIfStillOn,
  waitFor,
} from "../ip-pool/foreign";
import { releaseOrphanAddresses } from "../ip-pool/orphans";
import { withKeyedLocks } from "../keyed-mutex";
import {
  deleteTeamIfEmpty,
  takingAppsOut,
  teamGoesWithout,
  type LeavingOptions,
} from "../team-lifecycle/empty-team";
import { stopInFlight } from "../team-lifecycle/running";
import {
  requireTransferDestination,
  serverAccess,
  transferCandidates,
} from "../teams/transfer-targets";
import { userError } from "../../i18n/user-error";
import type { DatabaseType } from "../../types/database";
import { activityText } from "../../i18n/activity-text";

export interface AppTransferTarget {
  id: string;
  name: string;
  avatarUrl: string | null;
  serverAvailable: boolean;
  githubFollows: boolean;
}

export interface AppTransferDatabase {
  id: string;
  name: string;
  type: DatabaseType;
  logo: string | null;
  // The other apps of this team that use it, and stop reaching it once it leaves.
  alsoUsedBy: string[];
  // Null when the viewer cannot hand it over.
  transfer: DatabaseTransferInfo | null;
}

export interface AppTransferInfo {
  appName: string;
  serverName: string;
  homeLabel: string | null;
  sharedVarCount: number;
  backupCount: number;
  githubConnected: boolean;
  gitConnectionLabel: string | null;
  cronCount: number;
  databasesLost: string[];
  databases: AppTransferDatabase[];
  dedicatedIps: string[];
  portsClose: boolean;
  peopleLosingAccess: number;
  tokensLosingAccess: number;
  running: boolean;
  // Its last App: a delete-when-empty team goes with it, databases and backups included.
  deletesTeam: boolean;
  targets: AppTransferTarget[];
}

function repoOwner(repo: string | null, url: string | null): string | null {
  const fromRepo = repo?.split("/")[0]?.trim();
  if (fromRepo) return fromRepo.toLowerCase();
  const path = url
    ?.replace(/^https?:\/\/[^/]+\//, "")
    .split("/")[0]
    ?.trim();
  return path ? path.toLowerCase() : null;
}

const appColumns = {
  id: appsTable.id,
  name: appsTable.name,
  teamId: appsTable.teamId,
  serverId: appsTable.serverId,
  folderId: appsTable.folderId,
  projectId: appsTable.projectId,
  environmentId: appsTable.environmentId,
  repoRepo: appsTable.repoRepo,
  repoUrl: appsTable.repoUrl,
  repoInstallationId: appsTable.repoInstallationId,
  repoConnectionId: appsTable.repoConnectionId,
  autoDeploy: appsTable.autoDeploy,
  status: appsTable.status,
  migrateFromServerId: appsTable.migrateFromServerId,
  buildServerId: appsTable.buildServerId,
  previewServerId: appsTable.previewServerId,
  previewBaseDomain: appsTable.previewBaseDomain,
};

async function teamAppRow(appId: string, teamId: string) {
  const [app] = await getDb()
    .select(appColumns)
    .from(appsTable)
    .where(and(eq(appsTable.id, appId), eq(appsTable.teamId, teamId)))
    .limit(1);
  if (!app) throw userError("apps.notFound");
  return app;
}

export const appTransferInfo = cache(
  async (appId: string): Promise<AppTransferInfo> => {
    const { userId, teamId } = await requirePersonMembership();
    await requireAppCapability(appId, "move_apps");
    const db = getDb();
    const app = await teamAppRow(appId, teamId);

    const candidates = await transferCandidates(userId, teamId, "move_apps");
    const candidateIds = candidates.map((c) => c.id);
    const server = await serverAccess(app.serverId);
    const serverTeamIds = server.teamIds;

    const owner = repoOwner(app.repoRepo, app.repoUrl);
    const githubConnected = Boolean(app.repoInstallationId);
    const followTeams = new Set<string>();
    if (githubConnected && owner && candidateIds.length > 0) {
      const rows = await db
        .select({ teamId: githubAppsTable.teamId })
        .from(githubInstallationTable)
        .innerJoin(
          githubAppsTable,
          eq(githubAppsTable.id, githubInstallationTable.appId),
        )
        .where(
          and(
            inArray(githubAppsTable.teamId, candidateIds),
            sql`lower(${githubInstallationTable.accountLogin}) = ${owner}`,
          ),
        );
      for (const r of rows) followTeams.add(r.teamId);
    }

    const connectionLabel = app.repoConnectionId
      ? ((
          await db
            .select({ label: gitConnectionsTable.label })
            .from(gitConnectionsTable)
            .where(eq(gitConnectionsTable.id, app.repoConnectionId))
            .limit(1)
        )[0]?.label ?? null)
      : null;

    const [sharedVars, backups, crons, uses, granted, scoped, tokens] =
      await Promise.all([
        db
          .select({ n: count() })
          .from(sharedEnvVarAppsTable)
          .where(eq(sharedEnvVarAppsTable.appId, appId)),
        db
          .select({ n: count() })
          .from(backupsTable)
          .where(eq(backupsTable.appId, appId)),
        db
          .select({ n: count() })
          .from(cronJobsTable)
          .where(
            and(
              eq(cronJobsTable.appId, appId),
              eq(cronJobsTable.teamId, teamId),
            ),
          ),
        databaseUsesInTeam(teamId, { appIds: [appId] }),
        db
          .selectDistinct({ userId: appGrantsTable.userId })
          .from(appGrantsTable)
          .where(eq(appGrantsTable.appId, appId)),
        db
          .selectDistinct({ userId: membershipsTable.userId })
          .from(teamRoleScopeApps)
          .innerJoin(
            membershipsTable,
            and(
              eq(membershipsTable.roleId, teamRoleScopeApps.roleId),
              eq(membershipsTable.teamId, teamId),
            ),
          )
          .where(eq(teamRoleScopeApps.appId, appId)),
        db
          .select({ n: count() })
          .from(apiTokenAppsTable)
          .where(eq(apiTokenAppsTable.appId, appId)),
      ]);
    const dedicatedIps = (await heldOn(app.serverId))
      .filter((h) => h.appId === appId && h.teamId === teamId)
      .map((h) => h.address);
    const people = new Set([...granted, ...scoped].map((r) => r.userId));

    return {
      appName: app.name,
      serverName: server.name,
      homeLabel: await homeLabelFor(app),
      sharedVarCount: Number(sharedVars[0]?.n ?? 0),
      backupCount: Number(backups[0]?.n ?? 0),
      githubConnected,
      gitConnectionLabel: connectionLabel,
      cronCount: Number(crons[0]?.n ?? 0),
      databasesLost: uses.map((u) => u.databaseName),
      databases: await transferDatabases(
        teamId,
        appId,
        uses.map((u) => u.databaseId),
      ),
      dedicatedIps,
      portsClose: dedicatedIps.length > 0,
      peopleLosingAccess: people.size,
      tokensLosingAccess: Number(tokens[0]?.n ?? 0),
      running: app.status === "active",
      deletesTeam: await teamGoesWithout(teamId, [appId]),
      targets: candidates.map((c) => ({
        id: c.id,
        name: c.name,
        avatarUrl: teamAvatarUrl(c.image),
        serverAvailable: serverTeamIds ? serverTeamIds.has(c.id) : true,
        githubFollows: !githubConnected || followTeams.has(c.id),
      })),
    };
  },
);

async function transferDatabases(
  teamId: string,
  appId: string,
  ids: string[],
): Promise<AppTransferDatabase[]> {
  if (ids.length === 0) return [];
  const [rows, uses] = await Promise.all([
    getDb()
      .select({
        id: databasesTable.id,
        name: databasesTable.name,
        type: databasesTable.type,
        logo: databasesTable.logo,
      })
      .from(databasesTable)
      .where(inArray(databasesTable.id, ids))
      .orderBy(databasesTable.name),
    databaseUsesInTeam(teamId, { databaseIds: ids }),
  ]);
  return Promise.all(
    rows.map(async (d) => {
      const transfer = await databaseTransferInfo(d.id).catch(() => null);
      return {
        ...d,
        type: d.type as DatabaseType,
        alsoUsedBy: transfer
          ? uses
              .filter((u) => u.databaseId === d.id && u.appId !== appId)
              .map((u) => u.appName)
          : [],
        transfer,
      };
    }),
  );
}

async function homeLabelFor(app: {
  folderId: string | null;
  projectId: string | null;
  environmentId: string | null;
}): Promise<string | null> {
  const db = getDb();
  if (app.folderId) {
    const f = (
      await db
        .select({ name: foldersTable.name })
        .from(foldersTable)
        .where(eq(foldersTable.id, app.folderId))
        .limit(1)
    )[0];
    return f ? `folder ${f.name}` : null;
  }
  if (app.projectId) {
    const p = (
      await db
        .select({ name: projectsTable.name })
        .from(projectsTable)
        .where(eq(projectsTable.id, app.projectId))
        .limit(1)
    )[0];
    if (!p) return null;
    const e = app.environmentId
      ? (
          await db
            .select({ name: environmentsTable.name })
            .from(environmentsTable)
            .where(eq(environmentsTable.id, app.environmentId))
            .limit(1)
        )[0]
      : undefined;
    return e ? `project ${p.name} (${e.name})` : `project ${p.name}`;
  }
  return null;
}

export async function transferAppToTeam(
  appId: string,
  destTeamId: string,
  databaseIds: string[] = [],
  opts: LeavingOptions = {},
): Promise<void> {
  const { teamId } = await requirePersonMembership();
  await requireAppCapability(appId, "move_apps");
  await takingAppsOut(teamId, [appId], opts, () =>
    moveToTeam(appId, destTeamId, databaseIds),
  );
  await deleteTeamIfEmpty(teamId);
}

async function moveToTeam(
  appId: string,
  destTeamId: string,
  databaseIds: string[],
): Promise<void> {
  const { userId, teamId } = await requirePersonMembership();
  await requireAppCapability(appId, "move_apps");
  await requireAppCapability(appId, "manage_env");
  const userName = (await getCurrentUser())?.name ?? "Someone";
  const db = getDb();

  const app = await teamAppRow(appId, teamId);
  const destTeam = await requireTransferDestination({
    userId,
    fromTeamId: teamId,
    destTeamId,
    cap: "move_apps",
    noun: "app",
    serverId: app.serverId,
  });
  if (app.previewServerId) {
    const preview = await serverAccess(app.previewServerId);
    if (preview.teamIds && !preview.teamIds.has(destTeamId))
      throw userError("apps.transfer.previewServerClosed", {
        team: destTeam.name,
        server: preview.name,
      });
  }
  const buildServer = app.buildServerId
    ? await serverAccess(app.buildServerId)
    : null;
  const buildServerClosed = Boolean(
    buildServer?.teamIds && !buildServer.teamIds.has(destTeamId),
  );
  // Its hostnames and preview zone move with it, so no other app here may keep a share of them.
  const hostnames = await db
    .selectDistinct({ name: domainsTable.name })
    .from(domainsTable)
    .where(eq(domainsTable.appId, appId));
  for (const { name } of hostnames)
    await assertHostnameNotAnotherTeams(name, destTeamId, null, appId);
  if (app.previewBaseDomain)
    await assertPreviewBaseNotAnotherTeams(
      app.previewBaseDomain,
      destTeamId,
      appId,
    );
  // Sorted, so two transfers sharing databases take their locks in the same order.
  const databases = await Promise.all(
    [...new Set(databaseIds)]
      .sort()
      .map((id) => planDatabaseTransfer(id, destTeamId)),
  );
  const [claimSource] = await db
    .select({ slug: appsTable.slug, compose: appsTable.compose })
    .from(appsTable)
    .where(eq(appsTable.id, appId))
    .limit(1);
  const sourceTeam = (
    await db
      .select({ name: teamsTable.name })
      .from(teamsTable)
      .where(eq(teamsTable.id, teamId))
      .limit(1)
  )[0];

  let installationId = app.repoInstallationId;
  if (installationId) {
    const owner = repoOwner(app.repoRepo, app.repoUrl);
    const match = owner
      ? (
          await db
            .select({ id: githubInstallationTable.id })
            .from(githubInstallationTable)
            .innerJoin(
              githubAppsTable,
              eq(githubAppsTable.id, githubInstallationTable.appId),
            )
            .where(
              and(
                eq(githubAppsTable.teamId, destTeamId),
                sql`lower(${githubInstallationTable.accountLogin}) = ${owner}`,
              ),
            )
            .limit(1)
        )[0]
      : undefined;
    installationId = match?.id ?? null;
  }
  const connectionDropped = Boolean(app.repoConnectionId);
  const githubDropped =
    Boolean(app.repoInstallationId) && installationId === null;

  // A build still going would bring its App up on the network of the team it leaves.
  await stopInFlight([appId]);
  let left: Awaited<ReturnType<typeof publishedAmong>> = [];
  await withNetworkLock(
    { teamId: destTeamId, environmentId: null },
    async () => {
      await assertNoNameClash({
        to: { teamId: destTeamId, environmentId: null, serverId: app.serverId },
        claims: claimSource?.compose?.trim()
          ? composeNamesOnNetwork(claimSource.compose)
          : [stackName(claimSource?.slug ?? "")],
        exceptId: appId,
        subject: CLASH_SUBJECT.app,
      });
      for (const d of databases) await d.assertFree();
      const locks = [`app-lifecycle:${appId}`, ...databases.map((d) => d.id)];
      await withKeyedLocks(locks, async () => {
        left = await publishedAmong(
          claimSource?.slug ?? "",
          await heldByTeamOn(teamId, [app.serverId, app.migrateFromServerId]),
        );
        await db.transaction(async (tx) => {
          // In the move's own transaction: a Deplo that stops here still knows what is on the old team's addresses.
          await waitFor("app", appId, left, tx);
          for (const d of databases) await d.write(tx);
          await assertServerAccessibleTx(tx, app.serverId, destTeamId);
          await recordWorkloadTransfer(tx, {
            kind: "app",
            workloadId: appId,
            fromTeamId: teamId,
            toTeamId: destTeamId,
          });
          if (app.previewServerId)
            await assertServerAccessibleTx(tx, app.previewServerId, destTeamId);
          const moved = await tx
            .update(appsTable)
            .set({
              teamId: destTeamId,
              // One the new team cannot use would fail every build it starts.
              ...(buildServerClosed ? { buildServerId: null } : {}),
              folderId: null,
              projectId: null,
              environmentId: null,
              repoInstallationId: installationId,
              repoConnectionId: null,
              ...(githubDropped || connectionDropped
                ? { autoDeploy: false }
                : {}),
              updatedAt: nowIso(),
            })
            .where(and(eq(appsTable.id, appId), eq(appsTable.teamId, teamId)))
            .returning({ id: appsTable.id });
          // Somebody else transferred it while this one waited its turn.
          if (moved.length === 0) throw userError("apps.notFound");
          await tx
            .update(appStoreUpdates)
            .set({ teamId: destTeamId })
            .where(eq(appStoreUpdates.appId, appId));
          // A start its team's reactivation still owes.
          await tx
            .update(suspensionRunning)
            .set({ teamId: destTeamId })
            .where(
              or(
                eq(suspensionRunning.id, appId),
                inArray(
                  suspensionRunning.id,
                  tx
                    .select({ id: appPreviewsTable.id })
                    .from(appPreviewsTable)
                    .where(eq(appPreviewsTable.appId, appId)),
                ),
              ),
            );
          await tx
            .delete(appEnvironmentsTable)
            .where(eq(appEnvironmentsTable.appId, appId));
          await tx.delete(teamAppOrder).where(eq(teamAppOrder.appId, appId));
          await tx
            .delete(appGrantsTable)
            .where(eq(appGrantsTable.appId, appId));
          await tx
            .delete(teamRoleScopeApps)
            .where(eq(teamRoleScopeApps.appId, appId));
          await tx
            .delete(sharedEnvVarAppsTable)
            .where(eq(sharedEnvVarAppsTable.appId, appId));
          await deleteSchedules(
            tx,
            and(
              eq(backupsTable.appId, appId),
              eq(backupsTable.teamId, teamId),
            )!,
          );
          await tx
            .delete(cronJobsTable)
            .where(
              and(
                eq(cronJobsTable.appId, appId),
                eq(cronJobsTable.teamId, teamId),
              ),
            );
          await tx
            .delete(apiTokenAppsTable)
            .where(eq(apiTokenAppsTable.appId, appId));
          await tx
            .update(backupRunsTable)
            .set({ appId: null })
            .where(
              and(
                eq(backupRunsTable.appId, appId),
                eq(backupRunsTable.teamId, teamId),
              ),
            );
          await relinkBackupRuns(tx, "app", appId, destTeamId);
          await tx
            .update(activitiesTable)
            .set({ appId: null })
            .where(eq(activitiesTable.appId, appId));
        });
      });
    },
  );

  tellStateChanged(destTeamId, appId);
  for (const d of databases) await d.finish();
  // Its generated names leave the old team's addresses with it, for the new team's or the server's.
  const addresses = await Promise.all(
    [teamId, destTeamId].map((t) => heldByTeamOn(t, [app.serverId])),
  );
  for (const address of new Set(addresses.flat().map((h) => h.address)))
    await rehostTeamNames(app.serverId, destTeamId, address, userName);
  await reapplyNetworkAfterMove([appId]);
  await stopIfStillOn("app", appId, left);
  await releaseOrphanAddresses();

  await recordActivity(
    "app",
    activityText("apps.transferred", { app: app.name, team: destTeam.name }),
    userName,
    null,
    teamId,
  );
  await recordActivity(
    "app",
    activityText("apps.received", {
      app: app.name,
      team: sourceTeam?.name ?? "another team",
    }),
    userName,
    appId,
    destTeamId,
  );
}
