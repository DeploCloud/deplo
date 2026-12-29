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
import { ipAssignments } from "../../db/schema/control-plane/network";
import { publishAppChanged, publishTeamChanged } from "../../graphql/pubsub";
import { nowIso } from "../../ids";
import { withLinkWait } from "../../infra/agent-client/channel-pool";
import { LINK_WAIT_MS } from "../../infra/agent-link/protocol";
import { waitForReturningLinks } from "../../infra/agent-link/registry";
import { withoutRequestCache } from "../../request-cache";
import { shuttingDown } from "../../scheduler/lease";
import { dispatchAlert } from "../../notify/dispatch";
import { localized } from "../../notify/text";
import type { Deployment, LogLine } from "../../types/deployment";
import { formatBytes } from "../../utils";
import { syncPreviewComment } from "../preview-comment";
import { captureAfterReady } from "./screenshot";
import { destroyStack } from "./stack-lifecycle";
import { isHostingProfile } from "../../data/hosting/profile";
import { isSuspended, teamBounds } from "../../data/team-lifecycle/bounds";
import { stopWaiting } from "../../data/ip-pool/binding";

export function log(
  depId: string,
  level: LogLine["level"],
  text: string,
): void {
  appendLog(depId, { ts: nowIso(), level, text });
}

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
    log(
      depId,
      "warn",
      `data migration step failed: ${e instanceof Error ? e.message : String(e)}`,
    );
    return "nothing" as const;
  });
  if (outcome !== "rolled-back" && outcome !== "held") return;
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
  // The team already read "Deployed": the release did land, its data did not.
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

async function removeLatePreview(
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

type DeployStatusTable = typeof appsTable | typeof appPreviewsTable;

// A deploy queued behind another keeps the status from before the first one.
export const statusBeforeDeploy = (t: DeployStatusTable) =>
  sql<string>`case when ${t.status} in ('queued', 'building') then ${t.statusBeforeDeploy} else ${t.status} end`;

// A stopped build changed nothing on the server, so the status goes back to what it was.
export const statusAfterStoppedBuild = (t: DeployStatusTable) =>
  sql<string>`coalesce(${t.statusBeforeDeploy}, 'idle')`;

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
  const { agentHasDeploy } = await import("../agent-deploy");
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

// Queued deploys are DURABLE across a restart: no build ever started, so only `building` is orphaned.
export async function reconcileInFlightDeployments(): Promise<number> {
  const db = getDb();
  // Stopped between saving the app and asking for its deploy: nothing is on its way to end the wait.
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
  // A preview is queued before its deploy exists, so the same stop leaves it waiting too.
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
  const cut = await db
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
  const orphaned = await resumeCutDeploys(cut);
  if (orphaned.length > 0) {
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
      const { cancelInterruptedDeploy } = await import("../agent-deploy");
      for (const d of orphaned)
        void cancelInterruptedDeploy(d.id, serversOf(d));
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
    for (const id of previewIds)
      void syncPreviewComment(id, { kind: "failed" });
    for (const appId of affectedApps) publishAppChanged(appId);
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
    console.warn(
      `[deplo] reconciled ${orphaned.length} interrupted deployment(s) to error on startup`,
    );
  }
  return orphaned.length;
}
