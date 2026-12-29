import "server-only";

import { cache } from "react";
import { and, desc, eq, inArray } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { deployments as deploymentsTable } from "../../db/schema/control-plane/deployments";
import { actorName } from "../../auth/current-user";
import { requireActiveTeamId, requireMembership } from "../../membership";
import { appBuildsItsOwnImage } from "../../utils";
import { isOwnImage } from "../../deploy/deploy-key";
import { startDeployment } from "../../deploy/build/deploy-start";
import {
  loadDeployment,
  loadDeploymentsForApp,
  appInTeam,
} from "../app-graph-load";
import { requireAppCapability } from "../node-access";
import type { Deployment } from "../../types/deployment";
import { userError } from "../../i18n/user-error";

const ROLLBACK_SCAN_LIMIT = 200;

// "instant" re-runs an image still on the host; "rebuild" builds the commit again once that image was pruned.
export type RollbackMode = "instant" | "rebuild";

type RollbackApp = {
  status: string;
  serverId: string | null;
  rollbackKeep: number;
  source: string;
  compose: string | null;
  repoUrl: string | null;
  dockerImage: string | null;
};

type RollbackHistoryRow = Pick<
  Deployment,
  | "id"
  | "status"
  | "environment"
  | "imageRef"
  | "rollbackOf"
  | "serverId"
  | "commitSha"
>;

const APP_COLUMNS = {
  status: appsTable.status,
  serverId: appsTable.serverId,
  rollbackKeep: appsTable.rollbackKeep,
  source: appsTable.source,
  compose: appsTable.compose,
  repoUrl: appsTable.repoUrl,
  dockerImage: appsTable.dockerImage,
};

function productionHistory(appId: string) {
  return getDb()
    .select({
      id: deploymentsTable.id,
      status: deploymentsTable.status,
      environment: deploymentsTable.environment,
      imageRef: deploymentsTable.imageRef,
      rollbackOf: deploymentsTable.rollbackOf,
      serverId: deploymentsTable.serverId,
      commitSha: deploymentsTable.commitSha,
      commitMessage: deploymentsTable.commitMessage,
    })
    .from(deploymentsTable)
    .where(
      and(
        eq(deploymentsTable.appId, appId),
        eq(deploymentsTable.environment, "production"),
        inArray(deploymentsTable.status, ["ready", "error"]),
      ),
    )
    .orderBy(desc(deploymentsTable.createdAt), desc(deploymentsTable.seq))
    .limit(ROLLBACK_SCAN_LIMIT);
}

// Rollback re-runs an image a past build left ON THE HOST, Deplo pushes to no registry, so it must match retention.
export async function rollbackModeFor(
  dep: Deployment,
): Promise<RollbackMode | null> {
  if (dep.status !== "ready" || dep.environment !== "production") return null;
  const [app] = await getDb()
    .select(APP_COLUMNS)
    .from(appsTable)
    .where(eq(appsTable.id, dep.appId))
    .limit(1);
  if (!app) return null;
  const history = await productionHistory(dep.appId);
  return (
    rollbackTargets(app, history as RollbackHistoryRow[]).get(dep.id) ?? null
  );
}

// None after a failed deploy left the App in error: the last good version is then one to go back to.
function liveRelease<T extends RollbackHistoryRow>(
  app: RollbackApp,
  deps: T[],
): T | undefined {
  const newest = deps.find(
    (d) =>
      d.environment === "production" &&
      (d.status === "ready" ||
        (d.status === "error" && app.status === "error")),
  );
  return newest?.status === "ready" ? newest : undefined;
}

// ponytail: ranks SUCCESSFUL builds while the host ranks IMAGES, so a target at
// the very edge of the window can still be gone. The failure is legible, and the
// exact answer needs an image-listing RPC the agent does not have.
export function rollbackTargets(
  app: RollbackApp,
  deps: RollbackHistoryRow[],
): Map<string, RollbackMode> {
  const out = new Map<string, RollbackMode>();
  if (!appBuildsItsOwnImage({ ...app, repo: app.repoUrl })) return out;
  const production = deps.filter(
    (d) => d.environment === "production" && d.status === "ready",
  );
  const live = liveRelease(app, deps);
  // A rollback that rebuilt its commit made an image of its own; one that re-ran another's did not.
  const builds = production.filter(
    (d) => !d.rollbackOf || (d.imageRef && isOwnImage(d.imageRef, d.id)),
  );
  for (const d of builds
    .filter((d) => d.imageRef)
    .slice(0, Math.max(0, app.rollbackKeep) + 1)) {
    if (d.imageRef !== live?.imageRef && d.serverId === app.serverId)
      out.set(d.id, "instant");
  }
  if (!app.repoUrl || (app.source !== "github" && app.source !== "git"))
    return out;
  for (const d of builds) {
    if (
      !out.has(d.id) &&
      d.id !== live?.id &&
      d.commitSha &&
      d.commitSha !== live?.commitSha
    )
      out.set(d.id, "rebuild");
  }
  return out;
}

// The deployment the app goes back to from the header: the newest one before the live one.
export const rollbackTarget = cache(async function rollbackTarget(
  appId: string,
): Promise<{
  id: string;
  commitSha: string;
  commitMessage: string;
  rebuild: boolean;
} | null> {
  const teamId = await requireActiveTeamId();
  const [app] = await getDb()
    .select(APP_COLUMNS)
    .from(appsTable)
    .where(and(eq(appsTable.id, appId), eq(appsTable.teamId, teamId)))
    .limit(1);
  if (!app) return null;
  const history = await productionHistory(appId);
  const targets = rollbackTargets(app, history as RollbackHistoryRow[]);
  const target = history.find((d) => targets.has(d.id));
  return target
    ? {
        id: target.id,
        commitSha: target.commitSha,
        commitMessage: target.commitMessage,
        rebuild: targets.get(target.id) === "rebuild",
      }
    : null;
});

export async function rollbackDeployment(
  deploymentId: string,
): Promise<Deployment> {
  await requireMembership();
  const actor = await actorName();
  const dep = await loadDeployment(deploymentId);
  if (!dep) throw userError("deployments.notFound");
  const { membership } = await requireAppCapability(dep.appId, "rollback_apps");
  if (!(await appInTeam(dep.appId, membership.teamId)))
    throw userError("deployments.notFound");

  const [app] = await getDb()
    .select({ ...APP_COLUMNS, name: appsTable.name })
    .from(appsTable)
    .where(
      and(eq(appsTable.id, dep.appId), eq(appsTable.teamId, membership.teamId)),
    )
    .limit(1);
  if (!app) throw userError("apps.notFound");

  if (!appBuildsItsOwnImage({ ...app, repo: app.repoUrl })) {
    throw userError("deployments.rollback.noImage");
  }

  if (dep.environment !== "production")
    throw userError("deployments.rollback.productionOnly");
  if (dep.status !== "ready")
    throw userError("deployments.rollback.notReady", { status: dep.status });
  if (dep.rollbackOf && !(dep.imageRef && isOwnImage(dep.imageRef, dep.id)))
    throw userError("deployments.rollback.isRollback");

  const history = await loadDeploymentsForApp(dep.appId);
  const mode = rollbackTargets(app, history).get(dep.id);
  if (!mode) {
    const live = liveRelease(app, history);
    if (
      live &&
      (live.id === dep.id || (dep.imageRef && live.imageRef === dep.imageRef))
    )
      throw userError("deployments.rollback.alreadyRunning");
    if (live && dep.commitSha && live.commitSha === dep.commitSha)
      throw userError("deployments.rollback.sameCommit");
    if (!dep.imageRef) throw userError("deployments.rollback.noImageLeft");
    if (dep.serverId !== app.serverId)
      throw userError("deployments.rollback.otherServer");
    throw userError("deployments.rollback.imageGone", {
      app: app.name,
      count: app.rollbackKeep,
    });
  }

  const depId = await startDeployment(dep.appId, {
    environment: "production",
    creator: actor,
    branch: dep.branch,
    rollback: {
      deploymentId: dep.id,
      imageRef: mode === "instant" ? dep.imageRef : null,
      commitSha: dep.commitSha,
      commitMessage: dep.commitMessage,
      commitAuthor: dep.commitAuthor,
      commitSignature: dep.commitSignature,
      builtAt: dep.readyAt ?? dep.createdAt,
    },
  });
  return (await loadDeployment(depId))!;
}
