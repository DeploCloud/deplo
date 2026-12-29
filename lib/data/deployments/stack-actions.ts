import "server-only";

import { eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { deployments as deploymentsTable } from "../../db/schema/control-plane/deployments";
import { actorName } from "../../auth/current-user";
import { recordActivity } from "../activity";
import { activityText } from "../../i18n/activity-text";
import { syncProductionUrl } from "../domains/primary-domain";
import { assertNotPausedForMove } from "../deplo-move/source-guard";
import { startDeployment } from "../../deploy/build/deploy-start";
import { rerouteApp } from "../../deploy/build/reroute";
import { destroyStack } from "../../deploy/build/stack-lifecycle";
import { loadDeployment, appInTeam, appSourceInTeam } from "../app-graph-load";
import { requireAppCapability } from "../node-access";
import { REDEPLOY_MESSAGE } from "../../deploy/redeploy-message";
import type { Deployment } from "../../types/deployment";
import { userError } from "../../i18n/user-error";

export async function reloadApp(
  appId: string,
): Promise<"rerouted" | "unchanged" | "deferred"> {
  const { membership } = await requireAppCapability(appId, "control_apps");
  const actor = await actorName();
  if (!(await appInTeam(appId, membership.teamId)))
    throw userError("apps.notFound");
  await assertNotPausedForMove("app", appId);
  const result = await rerouteApp(appId);
  if (result !== "deferred") await syncProductionUrl(appId);
  if (result === "rerouted")
    await recordActivity(
      "app",
      activityText("deploy.routingReloaded"),
      actor,
      appId,
    );
  return result;
}

async function hasDeployed(appId: string): Promise<boolean> {
  const rows = await getDb()
    .select({ id: deploymentsTable.id })
    .from(deploymentsTable)
    .where(eq(deploymentsTable.appId, appId))
    .limit(1);
  return rows.length > 0;
}

export async function redeploy(
  appId: string,
  fromDeploymentId?: string | null,
  // Rebuild on a freshly fetched base image, for a security update that lives in it.
  opts: { pullBase?: boolean } = {},
): Promise<Deployment> {
  const { membership } = await requireAppCapability(appId, "deploy_apps");
  const actor = await actorName();
  const source = await appSourceInTeam(appId, membership.teamId);
  if (!source) throw userError("apps.notFound");
  const from = fromDeploymentId ? await loadDeployment(fromDeploymentId) : null;
  if (fromDeploymentId && from?.appId !== appId)
    throw userError("deployments.notFound");
  if (from?.environment === "preview")
    throw userError("deployments.previewRebuild");
  const depId = await startDeployment(appId, {
    environment: "production",
    creator: actor,
    commitMessage: opts.pullBase
      ? "Rebuild on a fresh base image"
      : (await hasDeployed(appId))
        ? REDEPLOY_MESSAGE[source]
        : "Initial deployment",
    branch: from?.branch || undefined,
    pullBase: opts.pullBase ?? false,
  });
  return (await loadDeployment(depId))!;
}

export async function teardownApp(
  deployKey: string,
  opts: { removeVolumes?: boolean } = {},
): Promise<boolean> {
  try {
    await destroyStack(deployKey, opts);
    return true;
  } catch {
    return false;
  }
}
