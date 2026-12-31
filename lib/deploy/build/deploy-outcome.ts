import "server-only";

import { and, eq, inArray, lt, lte, sql } from "drizzle-orm";
import { completePendingAppMigration } from "../../data/apps/server-move";
import { finalizeDeploymentLogs } from "../../data/deployments/logs";
import { sweepSupersededAppImages } from "../../data/docker-cleanup/deploy-sweep";
import { stopWaiting } from "../../data/ip-pool/binding";
import { isSuspended, teamBounds } from "../../data/team-lifecycle/bounds";
import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import {
  appPreviews as appPreviewsTable,
  deployments as deploymentsTable,
} from "../../db/schema/control-plane/deployments";
import { ipAssignments } from "../../db/schema/control-plane/network";
import { publishAppChanged, publishTeamChanged } from "../../graphql/pubsub";
import { nowIso } from "../../ids";
import { dispatchAlert } from "../../notify/dispatch";
import { localized } from "../../notify/text";
import { withoutRequestCache } from "../../request-cache";
import { shuttingDown } from "../../scheduler/lease";
import type { Deployment } from "../../types/deployment";
import { formatBytes, messageOf } from "../../utils";
import { syncPreviewComment } from "../preview-comment";
import {
  commentStoppedBuilds,
  type DeployTarget,
  log,
  removeLatePreview,
  setDep,
  setDeployState,
  statusAfterStoppedBuild,
} from "./deployment-state";
import { captureAfterReady } from "./screenshot";

export async function settleMove(
  depId: string,
  appId: string,
  serverId: string,
): Promise<void> {
  const outcome = await completePendingAppMigration(
    appId,
    serverId,
    (level, text) => log(depId, level, text),
  ).catch((e) => {
    log(depId, "warn", `data migration step failed: ${messageOf(e)}`);
    return "nothing" as const;
  });
  if (outcome === "rolled-back" || outcome === "held")
    await failMove(depId, appId);
}

/** The deploy of a move whose data did not arrive is a failed one, and the team hears it. */
export async function failMove(depId: string, appId: string): Promise<void> {
  await setDep(depId, { status: "error" });
  const [app] = await getDb()
    .select({
      name: appsTable.name,
      slug: appsTable.slug,
      teamId: appsTable.teamId,
    })
    .from(appsTable)
    .where(eq(appsTable.id, appId))
    .limit(1);
  // The team may have read "Deployed" already: the release did land, its data did not.
  if (app)
    dispatchAlert({
      teamId: app.teamId,
      key: "deployment_failed",
      ...localized((t) => ({
        title: t("deployments.failed.title", { name: app.name }),
        body: t("deployments.failed.body"),
      })),
      path: `/apps/${app.slug}`,
      appId,
    });
}

/** Only Deplo's own copies deploy in a suspended team or App (decision 2026-12-25): the App lands, then stays stopped. */
export async function holdIfSuspended(
  depId: string,
  appId: string,
): Promise<void> {
  const [app] = await getDb()
    .select({ teamId: appsTable.teamId })
    .from(appsTable)
    .where(eq(appsTable.id, appId))
    .limit(1);
  if (!app) return;
  // Imported here: the suspension's own modules reach this one.
  const { stopLanded } = await import("../../data/team-lifecycle/suspension");
  if (!(await stopLanded(app.teamId, appId))) return;
  const { suspended } = await withoutRequestCache(() => teamBounds(app.teamId));
  log(
    depId,
    "info",
    suspended
      ? "Its team is suspended, so the app stays stopped."
      : "The app is suspended, so it stays stopped.",
  );
}

/** A stopped build may still have come up on its server, after its preview was closed and removed. */
async function removeIfClosed(
  previewId: string,
  deployKey: string,
): Promise<void> {
  const [p] = await getDb()
    .select({ state: appPreviewsTable.state, status: appPreviewsTable.status })
    .from(appPreviewsTable)
    .where(eq(appPreviewsTable.id, previewId))
    .limit(1);
  if (!p) return;
  if (p.state !== "open" || p.status === "evicted" || p.status === "blocked")
    await removeLatePreview(previewId, deployKey);
}

const startOf = (depId: string) =>
  sql`(select ${deploymentsTable.startedAt} from ${deploymentsTable} where ${deploymentsTable.id} = ${depId})`;

const ranOn = (depId: string) =>
  sql`(select coalesce(${deploymentsTable.serverId}, ${appsTable.serverId}) from ${deploymentsTable} inner join ${appsTable} on ${appsTable.id} = ${deploymentsTable.appId} where ${deploymentsTable.id} = ${depId})`;

// Only changes made before the build started are in it; one made during the build still needs a deploy.
export async function clearPendingChangesCoveredBy(
  appId: string,
  depId: string,
): Promise<void> {
  await getDb()
    .update(appsTable)
    .set({ pendingChangesAt: null })
    .where(
      and(
        eq(appsTable.id, appId),
        lte(appsTable.pendingChangesAt, startOf(depId)),
      ),
    );
}

async function markStopped(depId: string, target: DeployTarget): Promise<void> {
  log(
    depId,
    "warn",
    "Build stopped by user - result discarded. A build already running on the host may finish in the background; its output is not deployed.",
  );
  const settled =
    target.kind === "preview"
      ? await getDb()
          .update(appPreviewsTable)
          .set({
            status: statusAfterStoppedBuild(appPreviewsTable),
            updatedAt: nowIso(),
          })
          .where(
            and(
              eq(appPreviewsTable.id, target.previewId),
              eq(appPreviewsTable.latestDeploymentId, depId),
              inArray(appPreviewsTable.status, ["queued", "building"]),
            ),
          )
          .returning({
            id: appPreviewsTable.id,
            status: appPreviewsTable.status,
          })
      : await getDb()
          .update(appsTable)
          .set({
            status: statusAfterStoppedBuild(appsTable),
            updatedAt: nowIso(),
          })
          .where(
            and(
              eq(appsTable.id, target.appId),
              eq(appsTable.latestDeploymentId, depId),
              inArray(appsTable.status, ["queued", "building"]),
            ),
          )
          .returning({ id: appsTable.id, status: appsTable.status });
  if (settled.length > 0) publishAppChanged(target.appId);
  if (target.kind === "preview") commentStoppedBuilds(settled);
}

export async function commitOutcome(
  depId: string,
  target: DeployTarget,
  depPatch: Partial<Deployment>,
  appPatch: Partial<typeof appsTable.$inferInsert>,
  opts: { rollback?: boolean } = {},
): Promise<boolean> {
  const ok = depPatch.status === "ready";
  // Its server agent still runs it: the next start reads how it ended (resumeCutDeploys).
  if (!ok && shuttingDown()) return false;
  // The CAS is the cancel check: a "Stop build" that already claimed the row must win over this outcome.
  const committed = await setDep(depId, depPatch, { onlyIfNotCanceled: true });
  // Unless its server had already put it live: what runs is this version, whatever the stop said.
  const landed =
    !committed &&
    ok &&
    !(await isSuspended(target.teamId, target.appId)) &&
    (await setDep(depId, depPatch));
  if (landed)
    log(
      depId,
      "warn",
      "The stop came too late: this version was already live on its server.",
    );
  if (!committed && !landed) {
    await markStopped(depId, target);
    // Stopped by a suspension, but its server finished it: a first deploy is on no list of what to stop.
    if (target.kind === "app")
      await holdIfSuspended(depId, target.appId).catch((e) =>
        console.warn(`[deplo] ${target.appId} is suspended but may run:`, e),
      );
    else await removeIfClosed(target.previewId, target.deployKey);
    return false;
  }
  const kept = await setDeployState(
    target,
    ok && target.kind !== "preview"
      ? {
          ...appPatch,
          restartLoopStoppedAt: null,
          restartsPausedAt: null,
          recoveryAlertOwed: false,
        }
      : appPatch,
  );
  if (!kept) {
    log(depId, "warn", "This preview was stopped while it was being built.");
    await setDep(depId, { status: "canceled" });
    return false;
  }
  if (ok && target.kind !== "preview") {
    await clearPendingChangesCoveredBy(target.appId, depId);
    // Only on the server it ran on: a stack the App left on another one may still be up.
    await stopWaiting(
      "app",
      target.appId,
      and(
        eq(ipAssignments.serverId, ranOn(depId)),
        lt(ipAssignments.releasedAt, startOf(depId)),
      ),
    );
  }
  if (ok)
    void import("../../security-updates/scheduler").then((m) => m.checkSoon());
  const what =
    target.kind === "preview"
      ? `${target.name} #${target.prNumber}`
      : target.name;
  dispatchAlert({
    teamId: target.teamId,
    key: ok ? "deployment_succeeded" : "deployment_failed",
    ...localized((t) => {
      const copy = ok
        ? opts.rollback
          ? "deployments.rolledBack"
          : "deployments.deployed"
        : "deployments.failed";
      return {
        title: t(`${copy}.title`, { name: what }),
        body: t(`${copy}.body`),
      };
    }),
    path:
      target.kind === "preview"
        ? `/apps/${target.slug}/pull-requests`
        : `/apps/${target.slug}`,
    appId: target.appId,
  });
  // Lists and counts on the team's open pages read the outcome.
  publishTeamChanged(target.teamId, "activity");
  if (target.kind === "preview" && depPatch.status) {
    const kind =
      depPatch.status === "ready"
        ? ("ready" as const)
        : depPatch.status === "error"
          ? ("failed" as const)
          : null;
    if (kind) void syncPreviewComment(target.previewId, { kind });
  }
  return true;
}

// Off the queue lane on purpose: a sweep or a screenshot takes long, and the next deploy must not wait on it.
export function afterDeployReady(depId: string, serverId: string): void {
  captureAfterReady(depId);
  void sweepSupersededAppImages(serverId).then((freed) => {
    if (freed <= 0) return;
    log(
      depId,
      "info",
      `Reclaimed ${formatBytes(freed)} of superseded images and build cache`,
    );
    void finalizeDeploymentLogs(depId);
  });
}

export async function isCanceled(depId: string): Promise<boolean> {
  const rows = await getDb()
    .select({ status: deploymentsTable.status })
    .from(deploymentsTable)
    .where(eq(deploymentsTable.id, depId))
    .limit(1);
  return rows[0]?.status === "canceled";
}

export async function settleIfCanceled(
  depId: string,
  target: DeployTarget,
): Promise<boolean> {
  if (!(await isCanceled(depId))) return false;
  await markStopped(depId, target);
  return true;
}
