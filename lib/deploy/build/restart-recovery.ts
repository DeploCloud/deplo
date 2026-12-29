import "server-only";

import {
  and,
  eq,
  inArray,
  isNotNull,
  isNull,
  notExists,
  sql,
} from "drizzle-orm";
import { loadAppGraph, loadDeployment } from "../../data/app-graph-load";
import {
  clearDeploymentLogs,
  finalizeDeploymentLogs,
} from "../../data/deployments/logs";
import { isHostingProfile } from "../../data/hosting/profile";
import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import {
  appPreviews as appPreviewsTable,
  deployments as deploymentsTable,
} from "../../db/schema/control-plane/deployments";
import { publishAppChanged } from "../../graphql/pubsub";
import { nowIso } from "../../ids";
import { withLinkWait } from "../../infra/agent-client/channel-pool";
import { LINK_WAIT_MS } from "../../infra/agent-link/protocol";
import { waitForReturningLinks } from "../../infra/agent-link/registry";
import { dispatchAlert } from "../../notify/dispatch";
import { localized } from "../../notify/text";
import { syncPreviewComment } from "../preview-comment";
import { holdIfSuspended, settleMove } from "./deploy-outcome";
import {
  log,
  setDeployState,
  statusAfterStoppedBuild,
  targetFor,
} from "./deployment-state";

/**
 * At startup: a move whose release is live but whose data a restart cut short is copied again from the server that
 * still holds it whole. A deploy waiting in the queue finishes its move itself.
 */
export async function resumeCutMoves(): Promise<string[]> {
  const { finishCutStarts } = await import("./move-start");
  const [cut] = await Promise.all([resumeCutCopies(), finishCutStarts()]);
  return cut;
}

const cutCopies = () =>
  getDb()
    .select({
      appId: appsTable.id,
      serverId: appsTable.serverId,
      from: appsTable.migrateFromServerId,
      depId: deploymentsTable.id,
    })
    .from(appsTable)
    .innerJoin(
      deploymentsTable,
      eq(deploymentsTable.id, appsTable.latestDeploymentId),
    )
    .where(
      and(
        isNotNull(appsTable.migrateFromServerId),
        eq(appsTable.dataCopyError, ""),
        eq(deploymentsTable.status, "ready"),
        eq(deploymentsTable.serverId, appsTable.serverId),
      ),
    );

async function resumeCutCopies(): Promise<string[]> {
  await waitForReturningLinks(
    (await cutCopies()).flatMap((c) => [c.serverId, c.from!]),
  );
  // Read again: a deploy started while the servers were on their way back finishes its move itself.
  const cut = await cutCopies();
  if (cut.length === 0) return [];
  const { applyDomainEditsMadeDuringBuild } =
    await import("./domain-edits-during-build");
  for (const c of cut) {
    log(
      c.depId,
      "warn",
      "A restart cut the move short: its data is copied again.",
    );
    await withLinkWait(LINK_WAIT_MS, () =>
      settleMove(c.depId, c.appId, c.serverId),
    );
    await holdIfSuspended(c.depId, c.appId);
    // The routes it was built with went with the restart, so they are applied again.
    await applyDomainEditsMadeDuringBuild(c.depId, c.appId, []);
    await finalizeDeploymentLogs(c.depId);
  }
  return cut.map((c) => c.appId);
}

interface CutDeploy {
  id: string;
  appId: string;
  serverId: string;
  buildServerId: string | null;
}

const serversOf = (d: CutDeploy) => [
  ...new Set([d.serverId, d.buildServerId].filter((s) => s !== null)),
];

// A deploy cut this soon starts over; past it, a build that takes the machine down would do it for ever.
const START_OVER_MS = 2 * 60_000;

/**
 * Queues again the deploys a restart cut: a server agent goes on alone, and answers a deploy it knows with that
 * same run, from its first line. One that no server had yet starts over. Returns the ones that are lost.
 */
async function resumeCutDeploys<T extends CutDeploy>(cut: T[]): Promise<T[]> {
  if (cut.length === 0) return cut;
  await waitForReturningLinks(cut.flatMap(serversOf));
  const { agentHasDeploy } = await import("../agent-deploy-cancel");
  const resumed = await Promise.all(
    cut.map(async (d) => {
      const [dep, app] = await Promise.all([
        loadDeployment(d.id),
        loadAppGraph(d.appId),
      ]);
      // A move's build starts over from its old server (startAfterCutBuild).
      if (!dep || !app || (app.migrateFromServerId && !dep.previewId))
        return false;
      const has = await agentHasDeploy(d.id, serversOf(d));
      const age = Date.now() - Date.parse(dep.startedAt ?? "");
      if (!has && !(has === false && age < START_OVER_MS)) return false;
      await clearDeploymentLogs(d.id);
      log(
        d.id,
        "info",
        "A restart interrupted this deploy, and it was picked up again: here is its log from the start.",
      );
      const queued = await getDb()
        .update(deploymentsTable)
        .set({ status: "queued" })
        .where(
          and(
            eq(deploymentsTable.id, d.id),
            eq(deploymentsTable.status, "building"),
          ),
        )
        .returning({ id: deploymentsTable.id });
      if (queued.length > 0)
        await setDeployState(targetFor(dep, app), { status: "queued" });
      return true;
    }),
  );
  return cut.filter((_, i) => !resumed[i]);
}

/** A stop between saving a row and asking for its deploy: nothing is on its way to end the wait. */
async function settleWaitsWithNoDeploy(): Promise<void> {
  const db = getDb();
  await db
    .update(appsTable)
    .set({ status: statusAfterStoppedBuild(appsTable), updatedAt: nowIso() })
    .where(
      and(
        inArray(appsTable.status, ["queued", "building"]),
        notExists(
          db
            .select({ id: deploymentsTable.id })
            .from(deploymentsTable)
            .where(
              and(
                eq(deploymentsTable.appId, appsTable.id),
                isNull(deploymentsTable.previewId),
                inArray(deploymentsTable.status, ["queued", "building"]),
              ),
            ),
        ),
      ),
    );
  await db
    .update(appPreviewsTable)
    .set({ status: "error", updatedAt: nowIso() })
    .where(
      and(
        inArray(appPreviewsTable.status, ["queued", "building"]),
        notExists(
          db
            .select({ id: deploymentsTable.id })
            .from(deploymentsTable)
            .where(
              and(
                eq(deploymentsTable.previewId, appPreviewsTable.id),
                inArray(deploymentsTable.status, ["queued", "building"]),
              ),
            ),
        ),
      ),
    );
}

const cutDeploys = () =>
  getDb()
    .select({
      id: deploymentsTable.id,
      appId: deploymentsTable.appId,
      previewId: deploymentsTable.previewId,
      teamId: appsTable.teamId,
      serverId: sql<string>`coalesce(${deploymentsTable.serverId}, ${appsTable.serverId})`,
      buildServerId: deploymentsTable.buildServerId,
    })
    .from(deploymentsTable)
    .innerJoin(appsTable, eq(appsTable.id, deploymentsTable.appId))
    .where(eq(deploymentsTable.status, "building"));

type OrphanedDeploy = Awaited<ReturnType<typeof cutDeploys>>[number];

function alertTeams(orphaned: OrphanedDeploy[]): void {
  const perTeam = new Map<string, number>();
  for (const d of orphaned)
    perTeam.set(d.teamId, (perTeam.get(d.teamId) ?? 0) + 1);
  for (const [teamId, n] of perTeam)
    dispatchAlert({
      teamId,
      key: "deployment_interrupted",
      ...localized((t) => ({
        title: t("deployments.interrupted.title", { count: n }),
        body: t("deployments.interrupted.body"),
      })),
      path: "/deployments",
    });
}

async function failOrphaned(orphaned: OrphanedDeploy[]): Promise<void> {
  const db = getDb();
  const affectedApps = new Set(orphaned.map((d) => d.appId));
  await db
    .update(deploymentsTable)
    .set({ status: "error" })
    .where(
      and(
        inArray(
          deploymentsTable.id,
          orphaned.map((d) => d.id),
        ),
        eq(deploymentsTable.status, "building"),
      ),
    );
  for (const dep of orphaned) {
    log(
      dep.id,
      "error",
      "Deployment interrupted by a control-plane restart and marked failed.",
    );
  }
  await Promise.all(orphaned.map((d) => finalizeDeploymentLogs(d.id)));
  const { startAfterCutBuild } = await import("./move-start");
  for (const d of orphaned)
    void withLinkWait(LINK_WAIT_MS, () => startAfterCutBuild(d.id))
      .then(() => finalizeDeploymentLogs(d.id))
      .catch((e) =>
        console.warn(`[deplo] ${d.appId}, after a build cut short:`, e),
      );
  // A server agent goes on alone, and would publish on an address another customer may have by now.
  if (await isHostingProfile()) {
    const { cancelInterruptedDeploy } = await import("../agent-deploy-cancel");
    for (const d of orphaned) void cancelInterruptedDeploy(d.id, serversOf(d));
  }
  await db
    .update(appsTable)
    .set({ status: "error", updatedAt: nowIso() })
    .where(
      and(
        inArray(appsTable.id, [...affectedApps]),
        eq(appsTable.status, "building"),
      ),
    );
  const previewIds = orphaned.flatMap((d) => d.previewId ?? []);
  await db
    .update(appPreviewsTable)
    .set({ status: "error", updatedAt: nowIso() })
    .where(
      and(
        inArray(appPreviewsTable.id, previewIds),
        eq(appPreviewsTable.status, "building"),
      ),
    );
  for (const id of previewIds) void syncPreviewComment(id, { kind: "failed" });
  for (const appId of affectedApps) publishAppChanged(appId);
  alertTeams(orphaned);
  console.warn(
    `[deplo] reconciled ${orphaned.length} interrupted deployment(s) to error on startup`,
  );
}

// Queued deploys are DURABLE across a restart: no build ever started, so only `building` is orphaned.
export async function reconcileInFlightDeployments(): Promise<number> {
  await settleWaitsWithNoDeploy();
  const orphaned = await resumeCutDeploys(await cutDeploys());
  if (orphaned.length > 0) await failOrphaned(orphaned);
  return orphaned.length;
}
