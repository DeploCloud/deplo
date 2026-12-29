import "server-only";

import { and, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";

import { getDb } from "../../db/client";
import {
  appStoreInstalls,
  appStoreUpdates,
} from "../../db/schema/control-plane/app-store";
import { apps } from "../../db/schema/control-plane/apps";
import { deployments } from "../../db/schema/control-plane/deployments";
import { isUniqueViolation } from "../../db/unique-violation";
import { cancelInterruptedDeploy } from "../../deploy/agent-deploy-cancel";
import { startDeployment } from "../../deploy/build/deploy-start";
import { rerouteApp } from "../../deploy/build/reroute";
import { stopContainer } from "../../deploy/build/stack-lifecycle";
import { deployRuns } from "../../deploy/deploy-queue";
import { activityText } from "../../i18n/activity-text";
import { keyErrorText, localizeErrorText } from "../../i18n/error-match";
import { userError } from "../../i18n/user-error";
import { newId, nowIso } from "../../ids";
import { withLinkWait } from "../../infra/agent-client/channel-pool";
import { LINK_WAIT_MS } from "../../infra/agent-link/protocol";
import { serverErrorText } from "../../infra/server-health";
import { withoutRequestCache } from "../../request-cache";
import { getStoreRelease, type StoreRelease } from "../../templates/releases";
import type { App, AppStatus } from "../../types/app";
import { dispatchAlert } from "../../notify/dispatch";
import { localized } from "../../notify/text";
import { recordActivity } from "../activity";
import { loadAppGraph } from "../app-graph-load";
import { setAppStatus, startAppStack } from "../apps/lifecycle";
import { claimTarget } from "../backups/execute-backup";
import { settleRestored } from "../backups/restore";
import { assertDataCopyIntact } from "../data-copy";
import { assertNotPausedForMove } from "../deplo-move/source-guard";
import { hasPendingLock, withKeyedLocks } from "../keyed-mutex";
import { assertNotMigrating } from "../migration-guard";
import { assertTeamWritable } from "../team-lifecycle/bounds";
import { stopInFlight } from "../team-lifecycle/running";
import { stopIfSuspended } from "../team-lifecycle/suspension";
import {
  applyChanges,
  changesFor,
  heldFrom,
  takeChangesBack,
  type StoreChanges,
} from "./changes";
import {
  answersNow,
  patiently,
  runsNow,
  runSteps,
  waitUntilAnswers,
  waitUntilUp,
} from "./checks";
import {
  deleteCopy,
  deleteOlderCopies,
  makeCopy,
  planCopy,
  restoreCopy,
} from "./copy";
import { runAsStoreUpdate } from "./guard";
import { Hold, HoldLostError, takeOver } from "./hold";
import { nextAutomaticHop, nextBlocked, nextHop, releasesAbove } from "./hops";
import {
  canGoBackFrom,
  isStuck,
  lastStoreUpdate,
  loadStoreInstall,
  notCopied,
  type StoreInstall,
  type StoreUpdateRow,
} from "./read";
import { pause, timing } from "./timing";

export interface UpdateBy {
  automatic: boolean;
  actor: string;
  userId: string | null;
  /** Asked before each further release: whether Deplo may still go on by itself. */
  goOn?: () => Promise<boolean>;
}

interface Job {
  hold: Hold;
  app: App;
  target: StoreRelease;
  changes: StoreChanges;
  /** Something of it ran when the update began. */
  ran: boolean;
}

/** Started: `done` settles once nothing of it runs any more, and never rejects. */
export interface Started {
  done: Promise<void>;
}

const BUSY: ReadonlySet<AppStatus> = new Set<AppStatus>([
  "queued",
  "building",
  "restoring",
  "stopping",
  "starting",
]);
const locksOf = (appId: string) => [
  `restore:${appId}`,
  `app-lifecycle:${appId}`,
];

/** The App, when nothing else works on it. */
async function assertIdle(appId: string): Promise<App> {
  const app = await loadAppGraph(appId);
  if (!app || app.deletingAt) throw userError("apps.notFound");
  await assertTeamWritable(app.teamId, appId);
  assertNotMigrating("app", app.name, app.migrationRunId);
  assertDataCopyIntact(app.name, app.dataCopyError);
  await assertNotPausedForMove("app", appId);
  const [deploying] = await getDb()
    .select({ id: deployments.id })
    .from(deployments)
    .where(
      and(
        eq(deployments.appId, appId),
        isNull(deployments.previewId),
        inArray(deployments.status, ["queued", "building"]),
      ),
    )
    .limit(1);
  if (deploying || BUSY.has(app.status) || app.migrateFromServerId)
    throw userError("apps.store.busy", { name: app.name });
  return app;
}

async function assertFree(appId: string): Promise<App> {
  const app = await assertIdle(appId);
  if (locksOf(appId).some(hasPendingLock))
    throw userError("apps.store.busy", { name: app.name });
  return app;
}

function inBackground(appId: string, run: () => Promise<void>): Started {
  const done = withoutRequestCache(() =>
    runAsStoreUpdate(appId, () => withLinkWait(LINK_WAIT_MS, run)),
  ).catch((e) => {
    if (!(e instanceof HoldLostError))
      console.error(`[deplo] the App Store update of ${appId} broke off:`, e);
  });
  return { done };
}

const installAt = (install: Pick<StoreInstall, "appId" | "release">) =>
  and(
    eq(appStoreInstalls.appId, install.appId),
    eq(appStoreInstalls.release, install.release),
  );

/** Claims the App for one update: `claim` writes its row while no backup, restore or other update can start. */
async function claim(
  app: App,
  install: StoreInstall,
  write: (
    tx: Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0],
  ) => Promise<StoreUpdateRow | undefined>,
): Promise<StoreUpdateRow> {
  const taken = () => userError("apps.store.updating", { name: app.name });
  try {
    return await getDb().transaction(async (tx) => {
      const [same] = await tx
        .select({ appId: appStoreInstalls.appId })
        .from(appStoreInstalls)
        .where(installAt(install))
        .for("update");
      if (!same) throw taken();
      await claimTarget(tx, app.teamId, app.id);
      const row = await write(tx);
      if (!row) throw taken();
      return row;
    });
  } catch (e) {
    if (isUniqueViolation(e, "app_store_updates_running_uq")) throw taken();
    throw e;
  }
}

/** Works out the next update and claims the App for it; null when it is not Deplo's to start by itself, or `following` another has to stop here. */
async function begin(
  appId: string,
  by: UpdateBy,
  following: boolean,
): Promise<Job | null> {
  const install = await loadStoreInstall(appId);
  if (!install) throw userError("apps.store.notManaged");
  const last = await lastStoreUpdate(install);
  if (last && isStuck(last)) throw userError("apps.store.goBackFirst");
  const app = await assertFree(appId);
  if (
    by.automatic &&
    (!install.autoUpdate ||
      app.status !== "active" ||
      (await notCopied(app)).length > 0)
  )
    return null;
  const above = await releasesAbove(install);
  const blocked = above.length === 0 && (await nextBlocked(install));
  if (blocked === "missing") throw userError("apps.store.versionMissing");
  if (blocked) throw userError("apps.store.needsNewerDeplo", { app: app.name });
  const target = by.automatic
    ? nextAutomaticHop(above, install.heldRelease)
    : nextHop(above, install.heldRelease);
  // One that asks something of its owner, or failed before, is only ever started by them.
  if (
    following &&
    !(target?.auto && target.release > (install.heldRelease ?? 0))
  )
    return null;
  if (!target) throw userError("apps.store.upToDate");
  const changes = await changesFor(
    app,
    await getStoreRelease(
      install.templateSlug,
      install.variantSlug,
      install.release,
    ),
    target,
  );
  const ran = await runsNow(app);
  const now = nowIso();
  const row = await claim(app, install, async (tx) => {
    // Switched off, or the App stopped, while the App Store was asked.
    if (by.automatic) {
      const [still] = await tx
        .select({ id: apps.id })
        .from(apps)
        .innerJoin(appStoreInstalls, eq(appStoreInstalls.appId, apps.id))
        .where(
          and(
            eq(apps.id, appId),
            eq(apps.status, "active"),
            eq(appStoreInstalls.autoUpdate, true),
          ),
        );
      if (!still) return undefined;
    }
    const [saved] = await tx
      .insert(appStoreUpdates)
      .values({
        id: newId("supd"),
        appId,
        teamId: app.teamId,
        fromRelease: install.release,
        fromVersion: install.version,
        toRelease: target.release,
        toVersion: target.version,
        automatic: by.automatic,
        status: "running",
        phase: "copying",
        createdByUserId: by.userId,
        wasRunning: ran || app.status !== "idle",
        composeBefore: app.compose ?? "",
        startedAt: now,
        heartbeatAt: now,
      })
      .returning();
    return saved;
  });
  return { hold: new Hold(row), app, target, changes, ran };
}

/** Starts the App's next update, and the ones after it that need nobody. */
export async function startUpdate(
  appId: string,
  by: UpdateBy,
): Promise<Started> {
  const first = await withoutRequestCache(() => begin(appId, by, false));
  if (!first) return { done: Promise.resolve() };
  return inBackground(appId, async () => {
    for (let job: Job | null = first; job && (await install(job, by));) {
      if (by.goOn && !(await by.goOn())) return;
      job = await begin(appId, by, true).catch((e) => {
        console.warn(`[deplo] ${appId} waits for its next update:`, e);
        return null;
      });
    }
  });
}

/** One whole update; false when the version from before runs again. */
async function install(job: Job, by: UpdateBy): Promise<boolean> {
  const { hold, app, target } = job;
  let touched = false;
  try {
    await forward(job, by, () => (touched = true));
  } catch (e) {
    if (e instanceof HoldLostError) throw e;
    hold.check();
    const error = serverErrorText(e);
    if (touched) await putBack(hold, error, by.actor);
    else await finish(hold, { status: "failed", error }, by.actor);
    return false;
  } finally {
    await hold.release();
  }
  await catchUp(app.id);
  await deleteOlderCopies(hold.update);
  await recordActivity(
    "app",
    activityText("apps.storeUpdated", {
      app: app.name,
      version: target.version,
    }),
    by.actor,
    app.id,
    app.teamId,
  );
  // Whoever pressed Update watches it.
  if (by.automatic)
    dispatchAlert({
      teamId: app.teamId,
      key: "store_app_updated",
      ...localized((t) => ({
        title: t("apps.storeUpdated.title", {
          name: app.name,
          version: target.version,
        }),
        body: t("apps.storeUpdated.body", {
          previous: hold.update.fromVersion,
        }),
      })),
      path: `/apps/${app.slug}/settings`,
      appId: app.id,
    });
  await stopIfSuspended(app.teamId, { kind: "app", id: app.id });
  return true;
}

/** The routes that changed while the update held the App. */
async function catchUp(appId: string): Promise<void> {
  await rerouteApp(appId).catch((e) =>
    console.warn(`[deplo] the routes of ${appId} wait for its next deploy:`, e),
  );
}

async function forward(
  { hold, app, target, changes, ran }: Job,
  by: UpdateBy,
  touching: () => void,
): Promise<void> {
  const { before, after } = target.steps;
  const answered = ran && (await answersNow(app));
  const plan = await patiently(hold, () => planCopy(hold));
  await withKeyedLocks(locksOf(app.id), async () => {
    // A deploy or a stop that began just before the claim shows now.
    await assertIdle(app.id);
    hold.check();
    touching();
    await setAppStatus(app.id, "restoring");
    await stopContainer(app.slug);
  });
  await makeCopy(hold, plan);

  if (before.length > 0) {
    await hold.save({ phase: "before" });
    await startAppStack(app.id, app.slug);
    await waitUntilUp(hold, app, app.compose);
    await runSteps(hold, app, before, changes.renames);
  }
  await hold.save({ phase: "deploying" }, (tx) =>
    applyChanges(tx, hold.update.id, app, changes, by.userId),
  );
  await deploy(hold, app, by.actor, target.version);
  if (after.length > 0) {
    await hold.save({ phase: "after" });
    await waitUntilUp(hold, app, changes.compose);
    await runSteps(hold, app, after, changes.renames);
  }
  await hold.save({ phase: "checking" });
  await waitUntilUp(hold, app, changes.compose, { stable: timing.stable });
  if (answered) await waitUntilAnswers(hold, (await loadAppGraph(app.id))!);
  if (!hold.update.wasRunning) await switchOff(hold, app);
  await hold.save(
    { status: "done", phase: null, finishedAt: nowIso() },
    async (tx) => {
      await tx
        .update(appStoreInstalls)
        .set({
          release: target.release,
          version: target.version,
          heldRelease: sql`nullif(greatest(${appStoreInstalls.heldRelease}, ${target.release}), ${target.release})`,
          updatedAt: nowIso(),
        })
        .where(eq(appStoreInstalls.appId, app.id));
    },
  );
}

async function deploy(
  hold: Hold,
  app: App,
  creator: string,
  version: string,
): Promise<void> {
  const id = await startDeployment(app.id, {
    creator,
    commitMessage: `Update to ${version}`,
  });
  for (const end = Date.now() + timing.deploy; ;) {
    await pause(timing.poll);
    hold.check();
    const [d] = await getDb()
      .select({ status: deployments.status })
      .from(deployments)
      .where(eq(deployments.id, id));
    if (d?.status === "ready") return;
    if (
      (d?.status !== "queued" && d?.status !== "building") ||
      Date.now() >= end
    )
      throw userError("apps.store.deployFailed", { version });
  }
}

/** It was stopped before, and ends stopped. */
async function switchOff(hold: Hold, app: App): Promise<void> {
  await patiently(hold, () => stopContainer(app.slug));
  await setAppStatus(app.id, "idle");
}

/** The version from before runs again: with its own data, unless the new one never got near it. */
async function putBack(
  hold: Hold,
  error: string | null,
  actor: string,
  blame = true,
): Promise<void> {
  const app = await loadAppGraph(hold.update.appId);
  if (!app) return;
  const update = hold.update;
  if (update.phase === "copying") {
    await startAgain(hold, app, error, actor, blame);
    return;
  }
  const undone = update.finishedAt !== null;
  await hold.save({ phase: "restoring", error });
  try {
    await patiently(
      hold,
      async () => {
        await endDeploys(hold, app);
        await hold.save({}, (tx) => takeChangesBack(tx, update));
        await setAppStatus(app.id, "restoring");
        await restoreCopy(hold);
      },
      timing.putBack,
    );
  } catch (e) {
    if (e instanceof HoldLostError) throw e;
    // What is written from here on would be lost when the data is back.
    await stopContainer(app.slug).catch((e) =>
      console.warn(`[deplo] ${app.slug} was not stopped:`, e),
    );
    await setAppStatus(app.id, "error");
    const why = userError("apps.store.restoreFailed", {
      error: serverErrorText(e),
    }).message;
    await finish(
      hold,
      { status: "failed", phase: "restoring", error: both(error, why) },
      actor,
    );
    return;
  }

  let after: string | null = null;
  try {
    await setAppStatus(app.id, "active");
    await settleRestored(app.id, true);
    if (update.wasRunning) await waitUntilUp(hold, app, update.composeBefore);
    else await switchOff(hold, app);
  } catch (e) {
    if (e instanceof HoldLostError) throw e;
    after = userError("apps.store.oldNotUp", {
      error: serverErrorText(e),
    }).message;
    await setAppStatus(app.id, "error");
  }
  await finish(
    hold,
    { status: undone ? "undone" : "failed", error: both(error, after) },
    actor,
    after === null,
  );
}

const both = (a: string | null, b: string | null) =>
  [a, b].filter(Boolean).join("\n") || null;

/** Nothing of the new version ran: the App only has to start again. */
async function startAgain(
  hold: Hold,
  app: App,
  error: string | null,
  actor: string,
  blame: boolean,
): Promise<void> {
  let after: string | null = null;
  if (hold.update.wasRunning)
    try {
      await patiently(
        hold,
        () => startAppStack(app.id, app.slug),
        timing.putBack,
      );
      await setAppStatus(app.id, "active");
    } catch (e) {
      if (e instanceof HoldLostError) throw e;
      after = userError("apps.store.oldNotUp", {
        error: serverErrorText(e),
      }).message;
      await setAppStatus(app.id, "error");
    }
  else await setAppStatus(app.id, "idle");
  await deleteCopy(hold.update);
  if (blame)
    await getDb()
      .update(appStoreInstalls)
      .set({ heldRelease: heldFrom(hold.update), updatedAt: nowIso() })
      .where(eq(appStoreInstalls.appId, app.id));
  await finish(hold, { status: "failed", error: both(error, after) }, actor);
}

/** No deploy of the new version may land on the data that is put back. */
async function endDeploys(hold: Hold, app: App): Promise<void> {
  await stopInFlight([app.id]);
  for (const end = Date.now() + timing.putBack; deployRuns(app.slug);) {
    if (Date.now() >= end)
      throw userError("apps.store.busy", { name: app.name });
    await pause(timing.poll);
    hold.check();
  }
  const mine = await getDb()
    .select({
      id: deployments.id,
      serverId: deployments.serverId,
      buildServerId: deployments.buildServerId,
    })
    .from(deployments)
    .where(
      and(
        eq(deployments.appId, app.id),
        isNull(deployments.previewId),
        gte(deployments.createdAt, hold.update.startedAt),
      ),
    );
  // A server goes on alone with a deploy whose Deplo went away.
  for (const d of mine)
    await cancelInterruptedDeploy(
      d.id,
      [...new Set([d.serverId ?? app.serverId, d.buildServerId])].filter(
        (s) => s !== null,
      ),
      timing.poll,
    );
}

/** Ends an update that installed nothing, or took a version back. */
async function finish(
  hold: Hold,
  end: {
    status: "failed" | "undone";
    phase?: "restoring";
    error: string | null;
  },
  actor: string,
  dataBack = false,
): Promise<void> {
  // An update that ended once before is one being undone.
  const goingBack = hold.update.finishedAt !== null;
  await hold.save({ phase: null, ...end, finishedAt: nowIso() });
  const { appId, teamId, fromVersion, toVersion } = hold.update;
  const error = end.error ?? "";
  const quoted = keyErrorText(error) ?? error;
  const { name: app = "", slug } = (await loadAppGraph(appId)) ?? {};
  await recordActivity(
    "app",
    end.status === "undone"
      ? activityText("apps.storeWentBack", { app, version: fromVersion })
      : goingBack
        ? activityText("apps.storeGoBackFailed", {
            app,
            version: fromVersion,
            error: quoted,
          })
        : activityText("apps.storeUpdateFailed", {
            app,
            version: toVersion,
            error: quoted,
          }),
    actor,
    appId,
    teamId,
  );
  if (end.status === "failed")
    dispatchAlert({
      teamId,
      key: "store_app_update_failed",
      ...localized((t, locale) => ({
        title: goingBack
          ? t("apps.storeGoBackFailed.title", {
              name: app,
              version: fromVersion,
            })
          : t("apps.storeUpdateFailed.title", {
              name: app,
              version: toVersion,
            }),
        body: end.phase
          ? t("apps.storeUpdateFailed.safe", { name: app })
          : t(
              dataBack
                ? "apps.storeUpdateFailed.body"
                : "apps.storeUpdateFailed.kept",
              {
                previous: fromVersion,
                error: localizeErrorText(locale, error),
              },
            ),
      })),
      path: `/apps/${slug}/settings`,
      appId,
    });
  // With its data still to be put back, the stack stays as the restore left it.
  if (!end.phase) await catchUp(appId);
  await stopIfSuspended(teamId, { kind: "app", id: appId });
}

/** Starts putting back the version and the data of before the last update. */
export async function startGoBack(
  appId: string,
  actor: string,
): Promise<Started> {
  const hold = await withoutRequestCache(async () => {
    const install = await loadStoreInstall(appId);
    if (!install) throw userError("apps.store.notManaged");
    const last = await lastStoreUpdate(install);
    if (!last || !canGoBackFrom(last, install))
      throw userError("apps.store.nothingToGoBack");
    const app = await assertFree(appId);
    const ran = await runsNow(app);
    const row = await claim(app, install, async (tx) => {
      const [reopened] = await tx
        .update(appStoreUpdates)
        // Its end stays: a running update that already ended once is one being undone.
        .set({
          status: "running",
          phase: "restoring",
          error: null,
          heartbeatAt: nowIso(),
          ...(last.status === "done"
            ? { wasRunning: ran || app.status !== "idle" }
            : {}),
        })
        .where(
          and(
            eq(appStoreUpdates.id, last.id),
            eq(appStoreUpdates.status, last.status),
            isNull(appStoreUpdates.archiveDeletedAt),
          ),
        )
        .returning();
      return reopened;
    });
    return new Hold(row);
  });
  return inBackground(appId, async () => {
    try {
      await putBack(hold, null, actor);
    } finally {
      await hold.release();
    }
  });
}

/** Takes back every update whose Deplo went away while it ran. */
export async function recoverStoreUpdates(): Promise<Started[]> {
  const cut = await getDb()
    .select({ id: appStoreUpdates.id })
    .from(appStoreUpdates)
    .where(
      and(
        eq(appStoreUpdates.status, "running"),
        lt(
          appStoreUpdates.heartbeatAt,
          new Date(Date.now() - timing.stale).toISOString(),
        ),
      ),
    );
  const started: Started[] = [];
  for (const { id } of cut) {
    const hold = await takeOver(id);
    if (!hold) continue;
    const { appId, phase, finishedAt } = hold.update;
    const error = finishedAt
      ? null
      : (hold.update.error ?? userError("apps.store.interrupted").message);
    started.push(
      inBackground(appId, async () => {
        try {
          await putBack(hold, error, "Deplo", phase !== "copying");
        } finally {
          await hold.release();
        }
      }),
    );
  }
  return started;
}
