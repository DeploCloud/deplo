import "server-only";

import {
  and,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  notExists,
  notInArray,
  sql,
} from "drizzle-orm";
import { completePendingAppMigration } from "../../data/apps/server-move";
import { loadAppGraph, loadDeployment } from "../../data/app-graph-load";
import {
  appendLog,
  clearDeploymentLogs,
  finalizeDeploymentLogs,
} from "../../data/deployments/logs";
import { sweepSupersededAppImages } from "../../data/docker-cleanup/deploy-sweep";
import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import {
  deployments as deploymentsTable,
  appPreviews as appPreviewsTable,
} from "../../db/schema/control-plane/deployments";
import { publishAppChanged } from "../../graphql/pubsub";
import { nowIso } from "../../ids";
import type { Deployment, LogLine } from "../../types/deployment";
import { syncPreviewComment } from "../preview-comment";
import { destroyStack } from "./stack-lifecycle";

export function log(
  depId: string,
  level: LogLine["level"],
  text: string,
): void {
  appendLog(depId, { ts: nowIso(), level, text });
}

export async function setDep(
  depId: string,
  patch: Partial<Deployment>,
  opts: { onlyIfNotCanceled?: boolean } = {},
): Promise<boolean> {
  const set: Record<string, unknown> = {};
  if (patch.status !== undefined) set.status = patch.status;
  if (patch.environment !== undefined) set.environment = patch.environment;
  if (patch.commitSha !== undefined) set.commitSha = patch.commitSha;
  if (patch.commitMessage !== undefined)
    set.commitMessage = patch.commitMessage;
  if (patch.commitAuthor !== undefined) set.commitAuthor = patch.commitAuthor;
  if (patch.commitSignature !== undefined)
    set.commitSignature = patch.commitSignature;
  if (patch.branch !== undefined) set.branch = patch.branch;
  if (patch.url !== undefined) set.url = patch.url;
  if (patch.startedAt !== undefined) set.startedAt = patch.startedAt;
  if (patch.readyAt !== undefined) set.readyAt = patch.readyAt;
  if (patch.buildDurationMs !== undefined)
    set.buildDurationMs = patch.buildDurationMs;
  if (patch.imageRef !== undefined) set.imageRef = patch.imageRef;
  if (patch.buildServerId !== undefined)
    set.buildServerId = patch.buildServerId;
  const rows = await getDb()
    .update(deploymentsTable)
    .set(set)
    .where(
      opts.onlyIfNotCanceled
        ? and(
            eq(deploymentsTable.id, depId),
            ne(deploymentsTable.status, "canceled"),
          )
        : eq(deploymentsTable.id, depId),
    )
    .returning({ appId: deploymentsTable.appId });
  const appId = rows[0]?.appId;
  if (appId && "status" in patch) publishAppChanged(appId);
  return rows.length > 0;
}

export type DeployTarget = {
  appId: string;
  teamId: string;
  name: string;
  slug: string;
} & (
  | { kind: "app" }
  | { kind: "preview"; previewId: string; prNumber: number; deployKey: string }
);

export function targetFor(
  dep: Pick<Deployment, "appId" | "previewId" | "prNumber" | "deployKey">,
  app: { teamId: string; name: string; slug: string },
): DeployTarget {
  const common = {
    appId: dep.appId,
    teamId: app.teamId,
    name: app.name,
    slug: app.slug,
  };
  return dep.previewId
    ? {
        ...common,
        kind: "preview",
        previewId: dep.previewId,
        prNumber: dep.prNumber ?? 0,
        deployKey: dep.deployKey || app.slug,
      }
    : { ...common, kind: "app" };
}

// Another deploy may be queued already: stopping that one goes back to how this one ended.
const settledAs = (status: string) =>
  status === "queued" || status === "building"
    ? {}
    : { statusBeforeDeploy: status };

export async function settlePreviewDeployState(
  previewId: string,
  deployKey: string,
  status: string | undefined,
): Promise<boolean> {
  const rows = await getDb()
    .update(appPreviewsTable)
    .set({
      ...(status === undefined ? {} : { status, ...settledAs(status) }),
      // The stack is about to exist again: from here on a teardown is owed.
      ...(status === "building" ? { tornDownAt: null } : {}),
      lastActivityAt: nowIso(),
      updatedAt: nowIso(),
    })
    .where(
      and(
        eq(appPreviewsTable.id, previewId),
        eq(appPreviewsTable.state, "open"),
        // Evicted or closed mid-build refuses the write, and the stack just brought up goes down below.
        notInArray(appPreviewsTable.status, ["evicted", "blocked"]),
      ),
    )
    .returning({ id: appPreviewsTable.id });
  if (rows.length > 0) return true;
  if (status === "active" || status === "error")
    await removeLatePreview(previewId, deployKey);
  return false;
}

export async function removeLatePreview(
  previewId: string,
  deployKey: string,
): Promise<void> {
  const gone = await destroyStack(deployKey, { removeVolumes: true })
    .then(() => true)
    .catch(() => false);
  // Not gone is written too: the close that came first saw no stack left, and the reaper has to come back.
  await getDb()
    .update(appPreviewsTable)
    .set({ tornDownAt: gone ? nowIso() : null, updatedAt: nowIso() })
    .where(eq(appPreviewsTable.id, previewId));
}

/** The pull request says what a stopped build left behind, instead of "Building" for good. */
export function commentStoppedBuilds(
  previews: { id: string; status: string }[],
): void {
  for (const p of previews)
    void syncPreviewComment(p.id, {
      kind:
        p.status === "active"
          ? "ready"
          : p.status === "error"
            ? "failed"
            : "canceled",
    });
}

export async function setDeployState(
  target: DeployTarget,
  patch: Partial<typeof appsTable.$inferInsert>,
): Promise<boolean> {
  if (target.kind === "preview") {
    const kept = await settlePreviewDeployState(
      target.previewId,
      target.deployKey,
      patch.status ?? undefined,
    );
    publishAppChanged(target.appId);
    return kept;
  } else {
    await getDb()
      .update(appsTable)
      .set({
        ...patch,
        ...(patch.status ? settledAs(patch.status) : {}),
        updatedAt: nowIso(),
      })
      .where(eq(appsTable.id, target.appId));
  }
  publishAppChanged(target.appId);
  return true;
}

type DeployStatusTable = typeof appsTable | typeof appPreviewsTable;

// A deploy queued behind another keeps the status from before the first one.
export const statusBeforeDeploy = (t: DeployStatusTable) =>
  sql<string>`case when ${t.status} in ('queued', 'building') then ${t.statusBeforeDeploy} else ${t.status} end`;

// A stopped build changed nothing on the server, so the status goes back to what it was.
export const statusAfterStoppedBuild = (t: DeployStatusTable) =>
  sql<string>`coalesce(${t.statusBeforeDeploy}, 'idle')`;
