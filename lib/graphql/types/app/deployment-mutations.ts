import { builder } from "../../builder";
import { DeploymentEnvironmentEnum, DeploymentStatusEnum } from "../enums";
import { AppRef, reloadApp } from "./app-object";
import { DeploymentRef } from "./deployment-object";
import { getAppById } from "@/lib/data/apps/listing";
import { setAppRollbackKeep } from "@/lib/data/apps/settings";
import {
  cancelDeployment,
  cancelAllDeployments,
  deleteDeployments,
  deleteAllDeployments,
} from "@/lib/data/deployments/cancel-and-delete";
import { rollbackDeployment } from "@/lib/data/deployments/rollback";
import { getDeployment } from "@/lib/data/deployments/deployment-queries";
import { retakeDeploymentScreenshot } from "@/lib/data/deployments/screenshot";
import { redeploy } from "@/lib/data/deployments/stack-actions";
import { renderAppStack } from "@/lib/deploy/build/app-stack-view";
import { acceptDataCopyLoss } from "@/lib/data/data-copy";
import { redactComposeForDisplay } from "@/lib/deploy/compose-redact";

builder.mutationFields((t) => ({
  renderComposeStack: t.field({
    type: "String",
    nullable: true,
    authScopes: { loggedIn: true },
    description: "Render the docker-compose stack an app would deploy.",
    args: { appId: t.arg.string({ required: true }) },
    resolve: async (_r, { appId }) => {
      // Team-scopes the request before rendering: renderAppStack itself is unscoped.
      const project = await getAppById(appId);
      if (!project) throw new Error("App not found");
      const yaml = await renderAppStack(project.id);
      // Served at the view floor: masks env values and the basic-auth htpasswd Traefik label.
      return yaml === null ? null : redactComposeForDisplay(yaml);
    },
  }),
  deployWithoutMigratedData: t.field({
    type: AppRef,
    authScopes: { capability: "deploy_apps" },
    description:
      "Accept that the data a migration or a move could not copy is not coming, " +
      "and deploy this app now: clears `dataCopyError` and starts a deploy, once " +
      "a move's old copy is stopped. The way out for an app whose source machine " +
      "has since been turned off, which is how a migration normally ends. " +
      'Recorded in Activity, with "Deployed" once that deploy is ready.',
    args: { id: t.arg.string({ required: true }) },
    resolve: async (_r, { id }) => {
      await acceptDataCopyLoss({ kind: "app", id });
      return reloadApp(id);
    },
  }),
  redeploy: t.field({
    type: DeploymentRef,
    authScopes: { capability: "deploy_apps" },
    unauthorizedError: () =>
      "You can’t redeploy this App with your current team role. Ask a team admin for the Deploy apps capability.",
    description:
      "Deploy the app again from the latest commit of its branch. With " +
      "`deploymentId`, the latest commit of that deployment's branch or tag " +
      "instead. A preview deployment is rebuilt with `redeployPreview`. " +
      "`pullBase` fetches a Dockerfile's base images again instead of reusing " +
      "the server's copies, which is how a fixed base image is picked up.",
    args: {
      appId: t.arg.string({ required: true }),
      deploymentId: t.arg.string({ required: false }),
      pullBase: t.arg.boolean({ required: false }),
    },
    resolve: (_r, { appId, deploymentId, pullBase }) =>
      redeploy(appId, deploymentId, { pullBase: pullBase ?? false }),
  }),
  rollbackDeployment: t.field({
    type: DeploymentRef,
    authScopes: { capability: "rollback_apps" },
    description:
      "Put an app back on a previous deployment by re-running the image that " +
      "build left on the server - no clone, no rebuild, no pull. When that image " +
      "is no longer kept, an app deployed from a repository rebuilds the " +
      "deployment's commit instead, which takes minutes. Only a successful " +
      "production deployment of an app Deplo builds can be rolled back to; ask " +
      "for `canRollback` and `rollbackRebuilds` on the deployment to know. The " +
      "code goes back and NOTHING ELSE does: the stack is rendered from the " +
      "app's current variables, domains, volumes, build settings and resource " +
      "limits. Returns the new deployment.",
    args: { deploymentId: t.arg.string({ required: true }) },
    resolve: (_r, { deploymentId }) => rollbackDeployment(deploymentId),
  }),
  retakeDeploymentScreenshot: t.field({
    type: DeploymentRef,
    nullable: true,
    authScopes: { capability: "configure_apps" },
    description:
      "Take the deployment's light and dark picture again, and wait for it. " +
      "Only the deployment its address serves today can be taken again. " +
      "Fails with the reason when the site answers with an error, comes out " +
      "blank or cannot be reached; the previous picture then stays.",
    args: { deploymentId: t.arg.string({ required: true }) },
    resolve: async (_r, { deploymentId }) => {
      await retakeDeploymentScreenshot(deploymentId);
      return getDeployment(deploymentId);
    },
  }),
  setAppRollbackKeep: t.field({
    type: AppRef,
    authScopes: { capability: "configure_apps" },
    description:
      "How many previous deployments this app can be rolled back to (0-20, " +
      "default 3). It is retention: the app's server keeps this many of its " +
      "images behind the running one. Takes effect on the next sweep - lowering " +
      "it removes nothing now, and raising it cannot bring back images already " +
      "removed.",
    args: {
      id: t.arg.string({ required: true }),
      count: t.arg.int({ required: true }),
    },
    resolve: async (_r, { id, count }) => {
      await setAppRollbackKeep(id, count);
      return reloadApp(id);
    },
  }),
  cancelDeployment: t.field({
    type: "Boolean",
    authScopes: { capability: "deploy_apps" },
    args: { id: t.arg.string({ required: true }) },
    resolve: (_r, { id }) => cancelDeployment(id),
  }),
  cancelAllDeployments: t.field({
    type: "Int",
    authScopes: { capability: "deploy_apps" },
    description:
      "Cancel every in-progress deployment (queued/building) for one app (appId given) or across the whole active team (appId omitted), optionally narrowed to the deployments view filters: one owning server (serverId), one environment, and/or one status. Terminal deployments are left. Returns how many builds were stopped.",
    args: {
      appId: t.arg.id({ required: false }),
      serverId: t.arg.id({ required: false }),
      environment: t.arg({ type: DeploymentEnvironmentEnum, required: false }),
      status: t.arg({ type: DeploymentStatusEnum, required: false }),
    },
    resolve: (_r, { appId, serverId, environment, status }) =>
      cancelAllDeployments(
        appId != null ? String(appId) : null,
        serverId != null ? String(serverId) : null,
        environment != null ? String(environment) : null,
        status != null ? String(status) : null,
      ),
  }),
  deleteDeployments: t.field({
    type: "Int",
    authScopes: { capability: "delete_apps" },
    description:
      "Delete finished deployments (ready/error/canceled) by id; in-progress ones (queued/building) are left to be canceled first. Returns how many were deleted.",
    args: { ids: t.arg.idList({ required: true }) },
    resolve: (_r, { ids }) => deleteDeployments(ids.map(String)),
  }),
  deleteAllDeployments: t.field({
    type: "Int",
    authScopes: { capability: "delete_apps" },
    description:
      "Delete every finished deployment for one app (appId given) or across the whole active team (appId omitted), optionally narrowed to the deployments view filters: one owning server (serverId), one environment, and/or one status. In-progress deployments are left. Returns how many were deleted.",
    args: {
      appId: t.arg.id({ required: false }),
      serverId: t.arg.id({ required: false }),
      environment: t.arg({ type: DeploymentEnvironmentEnum, required: false }),
      status: t.arg({ type: DeploymentStatusEnum, required: false }),
    },
    resolve: (_r, { appId, serverId, environment, status }) =>
      deleteAllDeployments(
        appId != null ? String(appId) : null,
        serverId != null ? String(serverId) : null,
        environment != null ? String(environment) : null,
        status != null ? String(status) : null,
      ),
  }),
}));
