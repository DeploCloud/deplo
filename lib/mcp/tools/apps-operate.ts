import * as z from "zod";
import { appId, tool, type McpToolDef } from "./tool-def";
import { APP_FIELDS, DEPLOYMENT_FIELDS } from "./apps-read";

export const APPS_OPS: McpToolDef[] = [
  tool({
    name: "deploy_app",
    title: "Deploy an app",
    description:
      "Build and deploy the app's current source. Returns the new deployment; poll get_deployment for the outcome.",
    group: "Apps",
    requires: "deploy_apps",
    input: z.object({ appId }),
    query: /* GraphQL */ `
      mutation McpRedeploy($appId: String!) {
        redeploy(appId: $appId) { ${DEPLOYMENT_FIELDS} }
      }
    `,
  }),
  tool({
    name: "rebuild_app",
    title: "Rebuild an app",
    description:
      "Rebuild the image from scratch and replace the running stack. Use when a cached layer is the problem.",
    group: "Apps",
    requires: "deploy_apps",
    destructive: true,
    input: z.object({ appId }),
    query: /* GraphQL */ `
      mutation McpRebuildApp($id: String!) { rebuildApp(id: $id) { ${APP_FIELDS} } }
    `,
    variables: (a) => ({ id: a.appId }),
  }),
  tool({
    name: "rollback_deployment",
    title: "Roll back to a deployment",
    description:
      "Put the app back on a previous deployment. It re-runs the image that shipped, or rebuilds its commit when the server no longer keeps it (rollbackRebuilds).",
    group: "Apps",
    requires: "rollback_apps",
    destructive: true,
    input: z.object({
      deploymentId: z
        .string()
        .describe("The deployment to return to (needs canRollback: true)."),
    }),
    query: /* GraphQL */ `
      mutation McpRollback($deploymentId: String!) {
        rollbackDeployment(deploymentId: $deploymentId) { ${DEPLOYMENT_FIELDS} }
      }
    `,
  }),
  tool({
    name: "cancel_deployments",
    title: "Cancel deployments in flight",
    description:
      "Stop builds or deploys in flight: one by its id, every one of an app or a server, or all: true for the whole team.",
    group: "Deployments",
    requires: "deploy_apps",
    input: z.object({
      id: z.string().optional().describe("One deployment's id."),
      appId: z.string().optional().describe("Every one of this app."),
      serverId: z.string().optional().describe("Every one on this server."),
      all: z
        .boolean()
        .optional()
        .describe("true: every one in the team. Needed to cancel them all."),
    }),
    variables: (a) => {
      const filtered = Boolean(a.appId || a.serverId || a.all);
      if (a.id && filtered)
        throw new Error(
          "Pass a deployment id, or appId / serverId / all, not both.",
        );
      if (!a.id && !filtered)
        throw new Error(
          "Pass a deployment id, an appId or a serverId, or all: true for every one in the team.",
        );
      return {
        id: a.id ?? "",
        appId: a.appId,
        serverId: a.serverId,
        one: Boolean(a.id),
        many: filtered,
      };
    },
    query: /* GraphQL */ `
      mutation McpCancelDeployments(
        $id: String!
        $appId: ID
        $serverId: ID
        $one: Boolean!
        $many: Boolean!
      ) {
        cancelDeployment(id: $id) @include(if: $one)
        cancelAllDeployments(appId: $appId, serverId: $serverId)
          @include(if: $many)
      }
    `,
  }),
  tool({
    name: "control_app",
    title: "Start or reload an app",
    description:
      "Start a stopped app, or re-apply its domains and routing without rebuilding. Reload is what you want after a domain or port change. To stop one, use stop_app.",
    group: "Apps",
    requires: "control_apps",
    idempotent: true,
    input: z.object({
      appId,
      action: z
        .enum(["start", "reload"])
        .describe("start brings the containers up; reload re-applies routing."),
    }),
    variables: (a) => ({
      id: a.appId,
      isStart: a.action === "start",
      isReload: a.action === "reload",
    }),
    query: /* GraphQL */ `
      mutation McpControlApp(
        $id: String!
        $isStart: Boolean!
        $isReload: Boolean!
      ) {
        startApp(id: $id) @include(if: $isStart) { ${APP_FIELDS} }
        reloadApp(id: $id) @include(if: $isReload)
      }
    `,
  }),
  tool({
    name: "stop_app",
    title: "Stop an app",
    description:
      "Stop the app's containers. The app stops serving traffic; nothing is deleted.",
    group: "Apps",
    requires: "control_apps",
    idempotent: true,
    destructive: true,
    input: z.object({ appId }),
    query: /* GraphQL */ `
      mutation McpStopApp($id: String!) { stopApp(id: $id) { ${APP_FIELDS} } }
    `,
    variables: (a) => ({ id: a.appId }),
  }),
  tool({
    name: "bulk_app_action",
    title: "Start, stop or restart a whole folder or project",
    description:
      "Apply one action to every app in a folder or project at once.",
    group: "Apps",
    requires: "control_apps",
    destructive: true,
    input: z
      .object({
        action: z.enum(["start", "stop", "restart"]),
        folderId: z.string().optional(),
        projectId: z.string().optional(),
      })
      .describe("Give exactly one of folderId or projectId."),
    query: /* GraphQL */ `
      mutation McpBulkAppAction(
        $action: BulkAppAction!
        $folderId: ID
        $projectId: ID
      ) {
        bulkAppAction(
          action: $action
          folderId: $folderId
          projectId: $projectId
        ) {
          ok
          failed
          error
        }
      }
    `,
  }),
  tool({
    name: "bulk_redeploy_apps",
    title: "Redeploy a whole folder or project",
    description: "Redeploy every app in a folder or project.",
    group: "Apps",
    requires: "deploy_apps",
    destructive: true,
    input: z.object({
      folderId: z.string().optional(),
      projectId: z.string().optional(),
    }),
    query: /* GraphQL */ `
      mutation McpBulkRedeploy($folderId: ID, $projectId: ID) {
        bulkRedeployApps(folderId: $folderId, projectId: $projectId) {
          ok
          failed
          error
        }
      }
    `,
  }),
];
