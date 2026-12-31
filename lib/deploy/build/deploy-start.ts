import "server-only";
import { appTraefikOverrides } from "../../data/apps/traefik-labels";
import { currentExtension } from "../../auth/request-context";

import { and, eq, gt, lt, notExists } from "drizzle-orm";
import { recordActivity, resolveActorUserId } from "../../data/activity";
import { activityText } from "../../i18n/activity-text";
import { loadAppGraph } from "../../data/app-graph-load";
import { deploymentToRow } from "../../data/app-graph-rows/deployment";
import { assertDataCopyIntact } from "../../data/data-copy";
import { clearDeploymentLogs } from "../../data/deployments/logs";
import { assertNotPausedForMove } from "../../data/deplo-move/source-guard";
import { primaryDomainRow } from "../../data/domains/primary-domain";
import { assertNotStoreUpdating } from "../../data/app-store/guard";
import { assertNotMigrating } from "../../data/migration-guard";
import { assertTeamWritable } from "../../data/team-lifecycle/bounds";
import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import {
  deployments as deploymentsTable,
  appPreviews as appPreviewsTable,
} from "../../db/schema/control-plane/deployments";
import { publishAppChanged } from "../../graphql/pubsub";
import { branchHead } from "../../github/commits";
import { githubFullName } from "../../github/repo-id";
import { newId, nowIso } from "../../ids";
import { userMayReachHost } from "../../membership";
import { usesPastedCompose } from "../../utils";
import type {
  CommitSignature,
  Deployment,
  DeploymentEnvironment,
} from "../../types/deployment";
import type { CertProvider } from "../../types/domain";
import { enqueueDeployment } from "../deploy-queue";
import { domainScheme } from "../domains";
import { resolveBuildServerFor } from "./build-attempt";
import { statusBeforeDeploy } from "./deployment-state";
import { userError } from "../../i18n/user-error";

export async function startDeployment(
  appId: string,
  opts: {
    environment?: DeploymentEnvironment;
    creator: string;
    creatorProvider?: string | null;
    commitMessage?: string;
    branch?: string;
    forceRecreate?: boolean;
    pullBase?: boolean;
    preview?: {
      id: string;
      deployKey: string;
      host: string;
      certProvider: CertProvider;
      prNumber: number;
      headSha?: string;
      serverId?: string | null;
    } | null;
    rollback?: {
      deploymentId: string;
      // Null rebuilds the commit, because the host no longer keeps that image.
      imageRef: string | null;
      commitSha: string;
      commitMessage: string;
      commitAuthor: string;
      commitSignature: CommitSignature | null;
      builtAt: string;
    } | null;
    /** Deplo's own copy (a Deplo move, leaving a removed server): it lands in a suspended team, stopped. */
    pastSuspension?: boolean;
  },
): Promise<string> {
  const project = await loadAppGraph(appId);
  if (!project) throw userError("apps.notFound");
  // Hooks, git pushes and previews reach here without a member's capability check.
  if (!opts.pastSuspension) await assertTeamWritable(project.teamId, appId);
  const preview = opts.preview ?? null;
  await appTraefikOverrides(appId, Boolean(preview));
  if (!preview && !project.migrateFromServerId)
    assertDataCopyIntact(project.name, project.dataCopyError);
  assertNotMigrating("app", project.name, project.migrationRunId);
  if (!preview) await assertNotStoreUpdating(project);
  // A preview is its own stack; the app's is the one a copy is reading.
  if (!preview) await assertNotPausedForMove("app", appId);
  // A source's own file never reaches the host, so the mark is a pasted stack's the App has left.
  if (usesPastedCompose(project))
    await assertHostReachStillGranted(appId, project.name);
  const rollback = opts.rollback ?? null;
  const environment = opts.environment ?? (preview ? "preview" : "production");
  if (preview && environment !== "preview") {
    throw new Error("A preview deployment must use the preview environment");
  }
  if (rollback && preview) {
    throw new Error("A pull request preview cannot be rolled back");
  }
  const branch = opts.branch ?? project.repo?.branch ?? "";
  // Known up front, so a building deploy already shows its commit; the build re-stamps the SHA it cloned.
  const fullName = githubFullName(project.repo);
  const depId = newId("dpl");
  const deployServerId = preview?.serverId || project.serverId;
  const [head, primaryRow, creatorUserId, buildServerId] = await Promise.all([
    rollback || preview || !project.repo?.installationId || !fullName
      ? null
      : branchHead(fullName, branch, project.repo.installationId),
    preview ? null : primaryDomainRow(appId),
    opts.creatorProvider ? null : resolveActorUserId(opts.creator),
    rollback?.imageRef
      ? null
      : resolveBuildServerFor(project, deployServerId, depId),
  ]);
  const domain = preview ? preview.host : (primaryRow?.name ?? "");
  const scheme = preview
    ? domainScheme({ certProvider: preview.certProvider })
    : primaryRow
      ? domainScheme(primaryRow)
      : "https";
  const url = domain ? `${scheme}://${domain}` : "";
  const deployKey = preview ? preview.deployKey : project.slug;

  const dep: Deployment = {
    id: depId,
    appId,
    status: "queued",
    environment,
    deployKey,
    previewId: preview?.id ?? null,
    prNumber: preview?.prNumber ?? null,
    commitSha: rollback?.commitSha ?? head?.sha ?? "",
    commitMessage:
      rollback?.commitMessage ||
      opts.commitMessage ||
      head?.message ||
      "Deploy",
    commitAuthor: rollback?.commitAuthor || head?.author || opts.creator,
    commitSignature: rollback
      ? rollback.commitSignature
      : (head?.signature ?? null),
    branch,
    url,
    createdAt: nowIso(),
    startedAt: null,
    readyAt: null,
    buildDurationMs: null,
    forceRecreate: opts.forceRecreate ?? false,
    pullBase: opts.pullBase ?? false,
    imageRef: rollback?.imageRef ?? null,
    rollbackOf: rollback?.deploymentId ?? null,
    creator: opts.creator,
    creatorUserId,
    creatorExtension: opts.creatorProvider ? null : currentExtension(),
    creatorProvider: opts.creatorProvider ?? null,
    creatorUser: null,
    serverId: deployServerId,
    buildServerId: null,
  };

  const [inserted] = await getDb()
    .insert(deploymentsTable)
    .values({
      ...deploymentToRow(dep),
      serverId: deployServerId,
      buildServerId,
    })
    .returning({ seq: deploymentsTable.seq });
  // Two started at once: the newest one stays, whichever of them gets here first.
  const isNewest = notExists(
    getDb()
      .select({ id: deploymentsTable.id })
      .from(deploymentsTable)
      .where(
        and(
          eq(deploymentsTable.appId, appId),
          eq(deploymentsTable.deployKey, deployKey),
          gt(deploymentsTable.seq, inserted!.seq),
        ),
      ),
  );
  await clearDeploymentLogs(depId);
  if (preview) {
    await getDb()
      .update(appPreviewsTable)
      .set({
        latestDeploymentId: depId,
        statusBeforeDeploy: statusBeforeDeploy(appPreviewsTable),
        status: "queued",
        url,
        ...(opts.preview?.headSha ? { headSha: opts.preview.headSha } : {}),
        lastActivityAt: nowIso(),
        updatedAt: nowIso(),
      })
      .where(and(eq(appPreviewsTable.id, preview.id), isNewest));
  } else {
    await getDb()
      .update(appsTable)
      .set({
        latestDeploymentId: depId,
        statusBeforeDeploy: statusBeforeDeploy(appsTable),
        status: "queued",
        updatedAt: nowIso(),
        productionUrl: domain ? url : null,
      })
      .where(and(eq(appsTable.id, appId), isNewest));
  }
  await recordActivity(
    "deployment",
    preview
      ? activityText("deploy.preview", {
          app: project.name,
          pr: String(preview.prNumber),
        })
      : rollback
        ? rollback.commitSha
          ? activityText("deploy.rollback", {
              app: project.name,
              commit: rollback.commitSha.slice(0, 7),
            })
          : activityText("deploy.rollbackDate", {
              app: project.name,
              date: rollback.builtAt.slice(0, 10),
            })
        : activityText("deploy.started", { app: project.name }),
    opts.creatorProvider
      ? { name: opts.creator, provider: opts.creatorProvider }
      : opts.creator,
    appId,
  );

  await getDb()
    .update(deploymentsTable)
    .set({ status: "canceled" })
    .where(
      and(
        eq(deploymentsTable.appId, appId),
        eq(deploymentsTable.deployKey, deployKey),
        eq(deploymentsTable.status, "queued"),
        lt(deploymentsTable.seq, inserted!.seq),
      ),
    );

  publishAppChanged(appId);

  enqueueDeployment({ depId, serverId: deployServerId, appId, buildServerId });
  return depId;
}

async function assertHostReachStillGranted(
  appId: string,
  appName: string,
): Promise<void> {
  const [row] = await getDb()
    .select({ by: appsTable.hostReachBy })
    .from(appsTable)
    .where(eq(appsTable.id, appId))
    .limit(1);
  if (!row?.by) return;
  if (await userMayReachHost(row.by)) return;
  throw userError("deployments.hostReachRevoked", { app: appName });
}
