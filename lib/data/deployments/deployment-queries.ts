import "server-only";

import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  gt,
  inArray,
  isNull,
  lte,
  sql,
} from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { deployments as deploymentsTable } from "../../db/schema/control-plane/deployments";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import { requireActiveTeamId } from "../../membership";
import {
  repoCommitUrl,
  githubPullRequestUrl,
  gitProfileUrl,
} from "../../utils";
import { loadDeployment, appInTeam, appScopeWhere } from "../app-graph-load";
import { assembleDeployment } from "../app-graph-rows/deployment";
import { authorOf, loadUserIdentities } from "../user-identity";
import { appReadOnly, teamBounds } from "../team-lifecycle/bounds";
import {
  appCapabilities,
  appCapabilitiesForTeam,
  memberAppCapabilities,
} from "../node-access";
import {
  rollbackModeFor,
  rollbackTargets,
  type RollbackMode,
} from "./rollback";
import { IN_PROGRESS } from "./cancel-and-delete";
import type { Deployment, DeploymentEnvironment } from "../../types/deployment";
import { logoSrc } from "../../apps/logo-src";

/** How many rows a list carries when nobody asks for another number. */
export const DEPLOYMENTS_LISTED = 200;

export async function listDeployments(filter?: {
  appId?: string;
  // With `perApp`, each of these Apps keeps its own newest rows instead of sharing `limit`.
  appIds?: string[];
  perApp?: number;
  environment?: DeploymentEnvironment;
  status?: Deployment["status"];
  limit?: number;
  offset?: number;
}): Promise<
  (Deployment & {
    serviceName: string;
    appSlug: string;
    appLogo: string | null;
    commitUrl: string | null;
    pullRequestUrl: string | null;
    creatorUrl: string | null;
    serverId: string | null;
    serverName: string | null;
    buildServerName: string | null;
    canRollback: boolean;
    rollbackRebuilds: boolean;
    appMigrating: boolean;
    appReadOnly: boolean;
  })[]
> {
  const teamId = await requireActiveTeamId();
  const wanted = filter?.appIds ?? (filter?.appId ? [filter.appId] : null);
  if (wanted?.length === 0) return [];
  const scopedApps = await getDb()
    .select({
      id: appsTable.id,
      name: appsTable.name,
      slug: appsTable.slug,
      logo: appsTable.logo,
      migrationRunId: appsTable.migrationRunId,
      serverId: appsTable.serverId,
      status: appsTable.status,
      rollbackKeep: appsTable.rollbackKeep,
      source: appsTable.source,
      // Only whether there is one is read: the whole YAML of every App is not.
      compose: sql<string | null>`substring(${appsTable.compose} from '\\S')`,
      dockerImage: appsTable.dockerImage,
      folderId: appsTable.folderId,
      projectId: appsTable.projectId,
      environmentId: appsTable.environmentId,
      repoProvider: appsTable.repoProvider,
      repoRepo: appsTable.repoRepo,
      repoUrl: appsTable.repoUrl,
    })
    .from(appsTable)
    .where(
      and(
        eq(appsTable.teamId, teamId),
        appScopeWhere(),
        wanted ? inArray(appsTable.id, wanted) : undefined,
      ),
    );
  const reach = await appCapabilitiesForTeam(
    teamId,
    scopedApps.map((p) => ({
      id: p.id,
      folderId: p.folderId ?? null,
      projectId: p.projectId ?? null,
      environmentId: p.environmentId ?? null,
    })),
  );
  // A deployment names its app, its commit and its URL, so an app in a folder the caller cannot see contributes none.
  const teamApps = scopedApps.filter((p) => (reach.get(p.id)?.length ?? 0) > 0);
  const byId = new Map(teamApps.map((p) => [p.id, p] as const));
  // One URL per App, not its image on every row: 200 rows carried 761 KB of logos.
  const logoOf = new Map(
    teamApps.map((p) => [p.id, logoSrc("app", p.id, p.logo)] as const),
  );
  const appIds = teamApps.map((p) => p.id);
  if (appIds.length === 0) return [];

  // Pages run over the newest 1000, so the rollback marks still see the live build.
  const offset = Math.max(filter?.offset ?? 0, 0);
  const limit = Math.max(filter?.limit ?? DEPLOYMENTS_LISTED, 1);
  const filtered = Boolean(filter?.environment || filter?.status);
  const rows = filter?.perApp
    ? await newestPerApp(appIds, filter.perApp)
    : await getDb()
        .select()
        .from(deploymentsTable)
        .where(inArray(deploymentsTable.appId, appIds))
        .orderBy(desc(deploymentsTable.createdAt), desc(deploymentsTable.seq))
        .limit(filtered ? 1000 : Math.min(offset + limit, 1000));

  const serverIds = [
    ...new Set(
      [
        ...rows.map((r) => r.serverId),
        ...rows.map((r) => r.buildServerId),
        ...teamApps.map((s) => s.serverId),
      ].filter((id): id is string => !!id),
    ),
  ];
  const serverNameById = new Map(
    serverIds.length === 0
      ? []
      : (
          await getDb()
            .select({ id: serversTable.id, name: serversTable.name })
            .from(serversTable)
            .where(inArray(serversTable.id, serverIds))
        ).map((s) => [s.id, s.name] as const),
  );

  const byApp = new Map<string, Deployment[]>();
  for (const row of rows) {
    const dep = assembleDeployment(row);
    const list = byApp.get(dep.appId);
    if (list) list.push(dep);
    else byApp.set(dep.appId, [dep]);
  }
  const rollbackable = new Map<string, RollbackMode>();
  for (const p of teamApps) {
    for (const [id, mode] of rollbackTargets(p, byApp.get(p.id) ?? [])) {
      rollbackable.set(id, mode);
    }
  }

  const [creators, bounds] = await Promise.all([
    loadUserIdentities(rows.map((r) => r.creatorUserId)),
    teamBounds(teamId),
  ]);

  return rows
    .map((row) => ({ dep: assembleDeployment(row), rowServerId: row.serverId }))
    .filter(
      ({ dep }) =>
        !filter?.environment || dep.environment === filter.environment,
    )
    .filter(({ dep }) => !filter?.status || dep.status === filter.status)
    .slice(offset, filter?.perApp ? undefined : offset + limit)
    .map(({ dep, rowServerId }) => {
      const p = byId.get(dep.appId);
      const serverId = rowServerId ?? p?.serverId ?? null;
      return {
        ...dep,
        creatorUser: authorOf(
          dep.creatorUserId,
          creators,
          dep.creatorExtension,
        ),
        canRollback: rollbackable.has(dep.id),
        rollbackRebuilds: rollbackable.get(dep.id) === "rebuild",
        appMigrating: Boolean(p?.migrationRunId),
        appReadOnly: appReadOnly(bounds, dep.appId),
        serviceName: p?.name ?? "",
        appSlug: p?.slug ?? "",
        appLogo: logoOf.get(dep.appId) ?? null,
        serverId,
        serverName: serverId ? (serverNameById.get(serverId) ?? null) : null,
        buildServerName:
          dep.buildServerId && dep.buildServerId !== serverId
            ? (serverNameById.get(dep.buildServerId) ?? null)
            : null,
        commitUrl: repoCommitUrl(
          { provider: p?.repoProvider, repo: p?.repoRepo, url: p?.repoUrl },
          dep.commitSha,
        ),
        pullRequestUrl: githubPullRequestUrl(
          { provider: p?.repoProvider, repo: p?.repoRepo, url: p?.repoUrl },
          dep.prNumber,
        ),
        creatorUrl: gitProfileUrl(dep.creatorProvider, dep.creator, p?.repoUrl),
      };
    });
}

function newestPerApp(appIds: string[], n: number) {
  const ranked = getDb()
    .select({
      id: deploymentsTable.id,
      rank: sql<number>`row_number() over (partition by ${deploymentsTable.appId} order by ${deploymentsTable.createdAt} desc, ${deploymentsTable.seq} desc)`.as(
        "rank",
      ),
    })
    .from(deploymentsTable)
    .where(inArray(deploymentsTable.appId, appIds))
    .as("ranked");
  return getDb()
    .select(getTableColumns(deploymentsTable))
    .from(deploymentsTable)
    .innerJoin(ranked, eq(ranked.id, deploymentsTable.id))
    .where(lte(ranked.rank, n))
    .orderBy(desc(deploymentsTable.createdAt), desc(deploymentsTable.seq));
}

export async function getDeployment(id: string): Promise<
  | (Deployment & {
      canRollback: boolean;
      rollbackRebuilds: boolean;
      live: boolean;
      serverName: string | null;
      buildServerName: string | null;
    })
  | null
> {
  const teamId = await requireActiveTeamId();
  const dep = await loadDeployment(id);
  if (!dep) return null;
  if (!(await appInTeam(dep.appId, teamId))) return null;
  // Same answer for "no such deployment" and "not yours", so the two cannot be told apart.
  if ((await appCapabilities(dep.appId)).length === 0) return null;
  const creators = await loadUserIdentities([dep.creatorUserId]);
  const mode = await rollbackModeFor(dep);
  const serverIds = [dep.serverId, dep.buildServerId].filter(
    (s): s is string => !!s,
  );
  const names = new Map(
    serverIds.length === 0
      ? []
      : (
          await getDb()
            .select({ id: serversTable.id, name: serversTable.name })
            .from(serversTable)
            .where(inArray(serversTable.id, serverIds))
        ).map((s) => [s.id, s.name] as const),
  );
  return {
    ...dep,
    creatorUser: authorOf(dep.creatorUserId, creators, dep.creatorExtension),
    canRollback: mode !== null,
    rollbackRebuilds: mode === "rebuild",
    live: await isLiveDeployment(dep),
    serverName: dep.serverId ? (names.get(dep.serverId) ?? null) : null,
    buildServerName:
      dep.buildServerId && dep.buildServerId !== dep.serverId
        ? (names.get(dep.buildServerId) ?? null)
        : null,
  };
}

// The one answering on the app's (or its preview's) addresses: ready, and no newer ready build.
async function isLiveDeployment(dep: Deployment): Promise<boolean> {
  if (dep.status !== "ready") return false;
  const newer = await getDb()
    .select({ id: deploymentsTable.id })
    .from(deploymentsTable)
    .where(
      and(
        eq(deploymentsTable.appId, dep.appId),
        dep.previewId
          ? eq(deploymentsTable.previewId, dep.previewId)
          : isNull(deploymentsTable.previewId),
        eq(deploymentsTable.status, "ready"),
        gt(deploymentsTable.createdAt, dep.createdAt),
      ),
    )
    .limit(1);
  return newer.length === 0;
}

export async function isFirstDeployment(dep: Deployment): Promise<boolean> {
  const [oldest] = await getDb()
    .select({ id: deploymentsTable.id })
    .from(deploymentsTable)
    .where(eq(deploymentsTable.appId, dep.appId))
    .orderBy(asc(deploymentsTable.createdAt), asc(deploymentsTable.seq))
    .limit(1);
  return oldest?.id === dep.id;
}

/** A deployment of this active-team App is queued or building. */
export async function appDeployInFlight(appId: string): Promise<boolean> {
  const teamId = await requireActiveTeamId();
  const rows = await getDb()
    .select({ id: deploymentsTable.id })
    .from(deploymentsTable)
    .innerJoin(appsTable, eq(appsTable.id, deploymentsTable.appId))
    .where(
      and(
        eq(deploymentsTable.appId, appId),
        eq(appsTable.teamId, teamId),
        inArray(deploymentsTable.status, IN_PROGRESS),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

export async function countActiveDeploymentsForTeam(
  teamId: string,
  userId: string,
): Promise<number> {
  const rows = await getDb()
    .select({
      id: deploymentsTable.appId,
      folderId: appsTable.folderId,
      projectId: appsTable.projectId,
      environmentId: appsTable.environmentId,
    })
    .from(deploymentsTable)
    .innerJoin(appsTable, eq(deploymentsTable.appId, appsTable.id))
    .where(
      and(
        eq(appsTable.teamId, teamId),
        appScopeWhere(),
        inArray(deploymentsTable.status, IN_PROGRESS),
      ),
    );
  const caps = await memberAppCapabilities(userId, teamId, rows);
  return rows.filter((r) => (caps.get(r.id)?.length ?? 0) > 0).length;
}
