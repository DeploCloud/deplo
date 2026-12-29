import "server-only";

import {
  and,
  desc,
  eq,
  exists,
  inArray,
  isNull,
  notExists,
  notInArray,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import {
  appPreviews as appPreviewsTable,
  deployments as deploymentsTable,
} from "../../db/schema/control-plane/deployments";
import { actorName } from "../../auth/current-user";
import { nowIso } from "../../ids";
import { requireCapability, requireMembership } from "../../membership";
import { publishAppChanged } from "../../graphql/pubsub";
import {
  commentStoppedBuilds,
  statusAfterStoppedBuild,
} from "../../deploy/build/deployment-state";
import { recordActivity } from "../activity";
import { activityText } from "../../i18n/activity-text";
import { loadDeployment } from "../app-graph-load";
import { hasAppCapability, requireAppCapability } from "../node-access";
import type { Deployment } from "../../types/deployment";
import { userError } from "../../i18n/user-error";
import { cancelAgentDeploys } from "../../deploy/agent-deploy-cancel";

const elapsedBuildMs = sql`case when ${deploymentsTable.startedAt} is null then null else greatest(0, (extract(epoch from (now() - ${deploymentsTable.startedAt})) * 1000)::bigint) end`;

export const IN_PROGRESS: Deployment["status"][] = ["queued", "building"];

export async function cancelDeployment(id: string): Promise<boolean> {
  await requireMembership();
  const actor = await actorName();
  const dep = await loadDeployment(id);
  if (!dep) throw userError("deployments.notFound");
  await requireAppCapability(dep.appId, "deploy_apps");
  if (!(await stopDeploymentRun(id, dep.appId))) return false;
  await recordActivity(
    "deployment",
    activityText("deploy.buildStopped"),
    actor,
    dep.appId,
  );
  return true;
}

/** Ungated: the caller resolved the deployment through its own gate. */
export async function stopDeploymentRun(
  id: string,
  appId: string,
): Promise<boolean> {
  const stopped = await getDb()
    .update(deploymentsTable)
    .set({ status: "canceled", buildDurationMs: elapsedBuildMs })
    .where(
      and(
        eq(deploymentsTable.id, id),
        // Part of the WHERE, not a pre-check: a build that finished since the read must not be flipped to canceled.
        inArray(deploymentsTable.status, IN_PROGRESS),
      ),
    )
    .returning({ id: deploymentsTable.id });
  if (stopped.length === 0) return false;
  // Not awaited: an unreachable server would hold the answer, and its agent then finishes the deploy as before.
  void cancelAgentDeploys(id);
  await settleAppAfterCancel(appId);
  publishAppChanged(appId);
  return true;
}

const onServer = (serverId: string) =>
  sql`coalesce(${deploymentsTable.serverId}, ${appsTable.serverId}) = ${serverId}`;

const newer = alias(deploymentsTable, "newer");

// What the App runs: with its row gone, rollback and the image cleanup would take an older one for it.
const runsNow = () =>
  sql<boolean>`(${deploymentsTable.environment} = 'production' and ${deploymentsTable.status} = 'ready' and ${notExists(
    getDb()
      .select({ id: newer.id })
      .from(newer)
      .where(
        and(
          eq(newer.appId, deploymentsTable.appId),
          eq(newer.environment, "production"),
          eq(newer.status, "ready"),
          sql`(${newer.createdAt}, ${newer.seq}) > (${deploymentsTable.createdAt}, ${deploymentsTable.seq})`,
        ),
      ),
  )})`;

type TerminalRow = { id: string; appId: string; runsNow: boolean };

async function terminalDeploymentRows(
  teamId: string,
  filter: {
    ids?: string[];
    appId?: string;
    serverId?: string;
    environment?: string;
    status?: string;
  },
): Promise<TerminalRow[]> {
  const conds = [
    eq(appsTable.teamId, teamId),
    notInArray(deploymentsTable.status, IN_PROGRESS),
  ];
  if (filter.appId) conds.push(eq(deploymentsTable.appId, filter.appId));
  if (filter.serverId) conds.push(onServer(filter.serverId));
  if (filter.environment)
    conds.push(eq(deploymentsTable.environment, filter.environment));
  if (filter.status) conds.push(eq(deploymentsTable.status, filter.status));
  if (filter.ids) conds.push(inArray(deploymentsTable.id, filter.ids));
  return getDb()
    .select({
      id: deploymentsTable.id,
      appId: deploymentsTable.appId,
      runsNow: runsNow(),
    })
    .from(deploymentsTable)
    .innerJoin(appsTable, eq(deploymentsTable.appId, appsTable.id))
    .where(and(...conds));
}

async function removeDeploymentRows(
  finished: TerminalRow[],
  teamId: string,
  userName: string,
): Promise<number> {
  const rows = finished.filter((r) => !r.runsNow);
  if (rows.length === 0) return 0;
  const deleted = await getDb()
    .delete(deploymentsTable)
    .where(
      inArray(
        deploymentsTable.id,
        rows.map((r) => r.id),
      ),
    )
    .returning({ id: deploymentsTable.id, appId: deploymentsTable.appId });
  const apps = new Set(deleted.map((d) => d.appId));
  // Deleting the latest deployment NULLs the app's pointer (FK set-null): the newest one left takes its place.
  if (apps.size > 0)
    await getDb()
      .update(appsTable)
      .set({
        latestDeploymentId: sql`${getDb()
          .select({ id: newer.id })
          .from(newer)
          .where(
            and(
              eq(newer.appId, appsTable.id),
              eq(newer.environment, "production"),
            ),
          )
          .orderBy(desc(newer.createdAt), desc(newer.seq))
          .limit(1)}`,
      })
      .where(
        and(
          inArray(appsTable.id, [...apps]),
          isNull(appsTable.latestDeploymentId),
        ),
      );
  for (const sid of apps) publishAppChanged(sid);
  if (deleted.length > 0)
    await recordActivity(
      "deployment",
      activityText("deploy.deleted", { count: deleted.length }),
      userName,
      apps.size === 1 ? [...apps][0]! : null,
      teamId,
    );
  return deleted.length;
}

async function mayManageAppFolder(
  appId: string,
  cap: "deploy_apps" | "delete_apps",
): Promise<boolean> {
  return hasAppCapability(appId, cap);
}

export async function deleteDeployments(ids: string[]): Promise<number> {
  const { membership } = await requireMembership();
  const actor = await actorName();
  const unique = [...new Set(ids)];
  if (unique.length === 0) return 0;
  const rows = await terminalDeploymentRows(membership.teamId, { ids: unique });
  if (rows.length === 0) return 0;
  for (const sid of new Set(rows.map((r) => r.appId)))
    await requireAppCapability(sid, "delete_apps");
  if (rows.every((r) => r.runsNow)) throw userError("deployments.runsNow");
  return removeDeploymentRows(rows, membership.teamId, actor);
}

async function folderPermittedRows<T extends { appId: string }>(
  rows: T[],
  cap: "deploy_apps" | "delete_apps",
): Promise<T[]> {
  const allowed = new Map<string, boolean>();
  const permitted: T[] = [];
  for (const r of rows) {
    if (!allowed.has(r.appId))
      allowed.set(r.appId, await mayManageAppFolder(r.appId, cap));
    if (allowed.get(r.appId)) permitted.push(r);
  }
  return permitted;
}

export async function deleteAllDeployments(
  appId?: string | null,
  serverId?: string | null,
  environment?: string | null,
  status?: string | null,
): Promise<number> {
  const { membership } = appId
    ? await requireAppCapability(appId, "delete_apps")
    : await requireCapability("delete_apps");
  const actor = await actorName();
  if (appId) {
    const rows = await terminalDeploymentRows(membership.teamId, {
      appId,
      serverId: serverId ?? undefined,
      environment: environment ?? undefined,
      status: status ?? undefined,
    });
    return removeDeploymentRows(rows, membership.teamId, actor);
  }
  const rows = await terminalDeploymentRows(membership.teamId, {
    serverId: serverId ?? undefined,
    environment: environment ?? undefined,
    status: status ?? undefined,
  });
  const permitted = await folderPermittedRows(rows, "delete_apps");
  return removeDeploymentRows(permitted, membership.teamId, actor);
}

async function inProgressDeploymentRows(
  teamId: string,
  filter: {
    appId?: string;
    serverId?: string;
    environment?: string;
    status?: string;
  },
): Promise<{ id: string; appId: string }[]> {
  const conds = [
    eq(appsTable.teamId, teamId),
    inArray(deploymentsTable.status, IN_PROGRESS),
  ];
  if (filter.appId) conds.push(eq(deploymentsTable.appId, filter.appId));
  if (filter.serverId) conds.push(onServer(filter.serverId));
  if (filter.environment)
    conds.push(eq(deploymentsTable.environment, filter.environment));
  if (filter.status) conds.push(eq(deploymentsTable.status, filter.status));
  return getDb()
    .select({ id: deploymentsTable.id, appId: deploymentsTable.appId })
    .from(deploymentsTable)
    .innerJoin(appsTable, eq(deploymentsTable.appId, appsTable.id))
    .where(and(...conds));
}

async function settleAppAfterCancel(appId: string): Promise<void> {
  const previews = await getDb()
    .update(appPreviewsTable)
    .set({
      status: statusAfterStoppedBuild(appPreviewsTable),
      updatedAt: nowIso(),
    })
    .where(
      and(
        eq(appPreviewsTable.appId, appId),
        inArray(appPreviewsTable.status, IN_PROGRESS),
        // The deploy it names is over: a preview being opened is queued before its deploy exists.
        exists(
          getDb()
            .select({ id: deploymentsTable.id })
            .from(deploymentsTable)
            .where(
              and(
                eq(deploymentsTable.id, appPreviewsTable.latestDeploymentId),
                eq(deploymentsTable.status, "canceled"),
              ),
            ),
        ),
        notExists(
          getDb()
            .select({ id: deploymentsTable.id })
            .from(deploymentsTable)
            .where(
              and(
                eq(deploymentsTable.previewId, appPreviewsTable.id),
                inArray(deploymentsTable.status, IN_PROGRESS),
              ),
            ),
        ),
      ),
    )
    .returning({ id: appPreviewsTable.id, status: appPreviewsTable.status });
  commentStoppedBuilds(previews);
  const remaining = await getDb()
    .select({ id: deploymentsTable.id })
    .from(deploymentsTable)
    .where(
      and(
        eq(deploymentsTable.appId, appId),
        isNull(deploymentsTable.previewId),
        inArray(deploymentsTable.status, IN_PROGRESS),
      ),
    )
    .limit(1);
  if (remaining.length > 0) return;
  await getDb()
    .update(appsTable)
    .set({ status: statusAfterStoppedBuild(appsTable), updatedAt: nowIso() })
    .where(
      and(
        eq(appsTable.id, appId),
        inArray(appsTable.status, ["building", "queued"]),
      ),
    );
}

async function cancelDeploymentRows(
  rows: { id: string; appId: string }[],
  teamId: string,
  userName: string,
): Promise<number> {
  if (rows.length === 0) return 0;
  const stopped = await getDb()
    .update(deploymentsTable)
    .set({ status: "canceled", buildDurationMs: elapsedBuildMs })
    .where(
      and(
        inArray(
          deploymentsTable.id,
          rows.map((r) => r.id),
        ),
        inArray(deploymentsTable.status, IN_PROGRESS),
      ),
    )
    .returning({ id: deploymentsTable.id, appId: deploymentsTable.appId });
  for (const d of stopped) void cancelAgentDeploys(d.id);
  const apps = new Set(stopped.map((d) => d.appId));
  for (const sid of apps) await settleAppAfterCancel(sid);
  for (const sid of apps) publishAppChanged(sid);
  if (stopped.length > 0)
    await recordActivity(
      "deployment",
      activityText("deploy.buildsStopped", { count: stopped.length }),
      userName,
      apps.size === 1 ? [...apps][0]! : null,
      teamId,
    );
  return stopped.length;
}

export async function cancelAllDeployments(
  appId?: string | null,
  serverId?: string | null,
  environment?: string | null,
  status?: string | null,
): Promise<number> {
  const { membership } = appId
    ? await requireAppCapability(appId, "deploy_apps")
    : await requireCapability("deploy_apps");
  const actor = await actorName();
  if (appId) {
    const rows = await inProgressDeploymentRows(membership.teamId, {
      appId,
      serverId: serverId ?? undefined,
      environment: environment ?? undefined,
      status: status ?? undefined,
    });
    return cancelDeploymentRows(rows, membership.teamId, actor);
  }
  const rows = await inProgressDeploymentRows(membership.teamId, {
    serverId: serverId ?? undefined,
    environment: environment ?? undefined,
    status: status ?? undefined,
  });
  const permitted = await folderPermittedRows(rows, "deploy_apps");
  return cancelDeploymentRows(permitted, membership.teamId, actor);
}
