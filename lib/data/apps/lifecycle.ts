import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { actorName } from "../../auth/current-user";
import { nowIso } from "../../ids";
import { startDeployment } from "../../deploy/build/deploy-start";
import { rerouteApp } from "../../deploy/build/reroute";
import {
  startContainer,
  stopContainer,
} from "../../deploy/build/stack-lifecycle";
import { appSourceInTeam, loadAppGraph } from "../app-graph-load";
import { hasPendingLock } from "../keyed-mutex";
import { requireAppCapability } from "../node-access";
import { assertDataCopyIntact } from "../data-copy";
import { assertNotPausedForMove } from "../deplo-move/source-guard";
import { forgetRow } from "../team-lifecycle/running";
import { recordActivity } from "../activity";
import { activityText } from "../../i18n/activity-text";
import { publishAppChanged } from "../../graphql/pubsub";
import { serverErrorText } from "../../infra/server-health";
import type { AppStatus, DeploySource } from "../../types/app";
import { userError } from "../../i18n/user-error";

export const errMsg = serverErrorText;

// Neither gated nor team-scoped: every caller resolved the app through a capability check first.
export async function setAppStatus(
  id: string,
  status: AppStatus,
): Promise<void> {
  await getDb()
    .update(appsTable)
    .set({ status, updatedAt: nowIso() })
    .where(eq(appsTable.id, id));
  publishAppChanged(id);
}

/** A refused Stop or Start changed nothing: the App says again what it said, unless something else wrote since. */
async function putStatusBack(
  id: string,
  during: "stopping" | "starting",
  before: AppStatus,
): Promise<void> {
  // Two clicks at once, or a panel that stopped halfway, leave no steady state to go back to.
  const status =
    before === "stopping" || before === "starting"
      ? during === "stopping"
        ? "active"
        : "idle"
      : before;
  await getDb()
    .update(appsTable)
    .set({ status, updatedAt: nowIso() })
    .where(and(eq(appsTable.id, id), eq(appsTable.status, during)));
  publishAppChanged(id);
}

export async function stopApp(id: string): Promise<void> {
  const { membership } = await requireAppCapability(id, "control_apps", {
    whileStuck: true,
  });
  const actor = await actorName();
  const project = await loadAppGraph(id);
  if (!project || project.teamId !== membership.teamId)
    throw userError("apps.notFound");
  await assertNotPausedForMove("app", id);
  // The copy starts it again when it ends, so the stop would be undone without a word.
  if (project.migrateFromServerId && hasPendingLock(`app-lifecycle:${id}`))
    throw userError("apps.lifecycle.moving", { app: project.name });

  await forgetRow({ kind: "app", id });
  await setAppStatus(id, "stopping");
  await recordActivity(
    "app",
    activityText("apps.stopping", { app: project.name }),
    actor,
    id,
  );
  try {
    await stopContainer(project.slug);
  } catch (e) {
    await putStatusBack(id, "stopping", project.status);
    throw userError("apps.lifecycle.notStopped", {
      app: project.name,
      error: errMsg(e),
    });
  }
  await setAppStatus(id, "idle");
}

export async function startApp(id: string): Promise<void> {
  const { membership } = await requireAppCapability(id, "control_apps");
  const actor = await actorName();
  const project = await loadAppGraph(id);
  if (!project || project.teamId !== membership.teamId)
    throw userError("apps.notFound");

  // Start is a second door onto the same volumes and skips the deploy pipeline, so it needs the same refusal.
  assertDataCopyIntact(project.name, project.dataCopyError);
  await assertNotPausedForMove("app", id);
  await getDb()
    .update(appsTable)
    // A start by hand settles what Deplo's own restarts left open, the recovery it owed included.
    .set({
      restartLoopStoppedAt: null,
      restartsPausedAt: null,
      recoveryAlertOwed: false,
    })
    .where(eq(appsTable.id, id));
  await setAppStatus(id, "starting");
  try {
    await startAppStack(id, project.slug);
  } catch (e) {
    await putStatusBack(id, "starting", project.status);
    throw userError("apps.lifecycle.notStarted", {
      app: project.name,
      error: errMsg(e),
    });
  }
  await setAppStatus(id, "active");
  await recordActivity(
    "app",
    activityText("apps.started", { app: project.name }),
    actor,
    id,
  );
}

/** Ungated: what Start does to an App's stack, for a caller that resolved the App through its own gate. */
export async function startAppStack(id: string, slug: string): Promise<void> {
  // compose start starts what it FINDS, on the network it was created with, so a moved stack must be re-rendered.
  await rerouteApp(id, { start: true });
  // A re-render brings up only the services it changed: the others start here.
  await startContainer(slug);
}

const REBUILD_MESSAGE: Record<DeploySource, string> = {
  github: "Rebuild from scratch",
  git: "Rebuild from scratch",
  upload: "Rebuild from scratch",
  "docker-image": "Pull the image again and recreate",
  compose: "Recreate the whole stack",
};

/** Returns the id of the deployment it queued. */
export async function rebuildApp(id: string): Promise<string> {
  const { membership } = await requireAppCapability(id, "deploy_apps");
  const actor = await actorName();
  const source = await appSourceInTeam(id, membership.teamId);
  if (!source) throw userError("apps.notFound");
  return startDeployment(id, {
    environment: "production",
    creator: actor,
    commitMessage: REBUILD_MESSAGE[source],
    forceRecreate: true,
  });
}
