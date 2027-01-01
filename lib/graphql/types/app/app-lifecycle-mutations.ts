import { builder } from "../../builder";
import { AppRef, reloadApp } from "./app-object";
import { bulkAppAction } from "@/lib/data/apps/bulk";
import { startAppDelete, startAppsDelete } from "@/lib/data/apps/delete";
import { stopApp, startApp, rebuildApp } from "@/lib/data/apps/lifecycle";
import { DELETE_EMPTY_TEAM } from "../delete-empty-team";
import { transferAppToTeam } from "@/lib/data/apps/team-transfer";
import { reloadApp as reapplyRouting } from "@/lib/data/deployments/stack-actions";
import { localizeErrorText } from "@/lib/i18n/error-match";
import { currentLocale } from "@/lib/i18n/request-locale";

const BulkAppActionEnum = builder.enumType("BulkAppAction", {
  description:
    "A lifecycle action run over every app in a folder or project: start, " +
    "stop, or restart (stop then start).",
  values: ["start", "stop", "restart"] as const,
});

const BulkAppActionResultRef = builder
  .objectRef<{ ok: number; failed: number; error: string | null }>(
    "BulkAppActionResult",
  )
  .implement({
    description:
      "The outcome of a bulk action: how many apps it ran on, how many " +
      "refused or failed, and the first failure's message. Apps the caller " +
      "can't reach are not counted at all.",
    fields: (t) => ({
      ok: t.exposeInt("ok"),
      failed: t.exposeInt("failed"),
      error: t.string({
        nullable: true,
        resolve: (r) => r.error && localizeErrorText(currentLocale(), r.error),
      }),
    }),
  });

builder.mutationFields((t) => ({
  stopApp: t.field({
    type: AppRef,
    authScopes: { capability: "control_apps" },
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_r, { id }) => {
      await stopApp(id);
      return reloadApp(id);
    },
  }),
  startApp: t.field({
    type: AppRef,
    authScopes: { capability: "control_apps" },
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_r, { id }) => {
      await startApp(id);
      return reloadApp(id);
    },
  }),
  rebuildApp: t.field({
    type: AppRef,
    description:
      "Rebuild the image from the current source and REPLACE the running " +
      "container, even if nothing about the stack changed. Volumes, domains " +
      "and data are untouched.",
    authScopes: { capability: "deploy_apps" },
    unauthorizedError: () =>
      "You can’t rebuild this App with your role in this team. Ask a team admin for the Deploy apps permission.",
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_r, { id }) => {
      await rebuildApp(id);
      return reloadApp(id);
    },
  }),
  reloadApp: t.field({
    type: "String",
    authScopes: { capability: "control_apps" },
    description:
      "Re-apply the app's routing (domains + basic auth) to the running stack without a rebuild. Returns 'rerouted', 'unchanged', or 'deferred'.",
    args: { id: t.arg.id({ required: true }) },
    resolve: (_r, { id }) => reapplyRouting(id),
  }),
  transferAppToTeam: t.field({
    type: "Boolean",
    authScopes: { capability: "move_apps" },
    description:
      "Hand this app over to another team the viewer belongs to. A live app " +
      "restarts briefly on that team's network (nothing is rebuilt); it leaves " +
      "its folder/project, loses its shared-variable links, backup schedules " +
      "and cron jobs, and keeps its GitHub connection only if the destination " +
      "team has its own installation on that account. Returns true.",
    args: {
      id: t.arg.id({ required: true }),
      teamId: t.arg.id({ required: true }),
      databaseIds: t.arg.idList({
        required: false,
        description:
          "Databases to hand over with it, from appTransferInfo. Each needs " +
          "move_databases in both teams; all of it moves, or nothing does.",
      }),
      deleteEmptyTeam: t.arg.boolean({
        required: false,
        description: DELETE_EMPTY_TEAM,
      }),
    },
    resolve: async (
      _r,
      { id: appId, teamId, databaseIds, deleteEmptyTeam },
    ) => {
      await transferAppToTeam(appId, teamId, databaseIds ?? [], {
        deleteEmptyTeam: deleteEmptyTeam ?? false,
      });
      return true;
    },
  }),
  deleteApp: t.field({
    type: "Boolean",
    authScopes: { capability: "delete_apps" },
    unauthorizedError: () =>
      "You can’t delete this App with your role in this team. Ask a team admin for the Delete apps permission.",
    description:
      "Delete the app. Returns as soon as the deletion is RECORDED - from that " +
      "moment the app is refused by every gate and gone from the product, and " +
      "the stack teardown finishes on the host behind the response. Its stored " +
      "backups are deleted first; if one cannot be, nothing is deleted.",
    args: {
      id: t.arg.id({ required: true }),
      deleteEmptyTeam: t.arg.boolean({
        required: false,
        description: DELETE_EMPTY_TEAM,
      }),
    },
    resolve: async (_r, { id, deleteEmptyTeam }) => {
      await startAppDelete(id, { deleteEmptyTeam: deleteEmptyTeam ?? false });
      return true;
    },
  }),
  deleteApps: t.field({
    type: "Int",
    authScopes: { capability: "delete_apps" },
    unauthorizedError: () =>
      "You can’t delete these Apps with your role in this team. Ask a team admin for the Delete apps permission.",
    description:
      "Bulk-delete several apps. Returns how many were recorded as deleted; the " +
      "bounded-concurrency teardown runs behind the response.",
    args: {
      ids: t.arg.idList({ required: true }),
      deleteEmptyTeam: t.arg.boolean({
        required: false,
        description: DELETE_EMPTY_TEAM,
      }),
    },
    resolve: (_r, { ids, deleteEmptyTeam }) =>
      startAppsDelete(ids.map(String), {
        deleteEmptyTeam: deleteEmptyTeam ?? false,
      }),
  }),
  bulkAppAction: t.field({
    type: BulkAppActionResultRef,
    authScopes: { capability: "control_apps" },
    description:
      "Start, stop or restart EVERY app in one folder (its whole subtree), " +
      "one project (every environment) or a list of apps. Gated again per " +
      "app, so it only touches the ones the caller may control; one failure " +
      "never stops the rest. Give exactly one of folderId / projectId / appIds.",
    args: {
      action: t.arg({ type: BulkAppActionEnum, required: true }),
      folderId: t.arg.id({ required: false }),
      projectId: t.arg.id({ required: false }),
      appIds: t.arg.idList({ required: false }),
    },
    resolve: (_r, { action, folderId, projectId, appIds }) =>
      bulkAppAction(action, {
        folderId: folderId ? String(folderId) : null,
        projectId: projectId ? String(projectId) : null,
        appIds: appIds?.map(String) ?? null,
      }),
  }),
  bulkRedeployApps: t.field({
    type: BulkAppActionResultRef,
    authScopes: { capability: "deploy_apps" },
    unauthorizedError: () =>
      "You can’t redeploy these Apps with your role in this team. Ask a team admin for the Deploy apps permission.",
    description:
      "Redeploy EVERY app in one folder (its whole subtree), one project " +
      "(every environment) or a list of apps: the bulk twin of `redeploy`. " +
      "Give exactly one of folderId / projectId / appIds.",
    args: {
      folderId: t.arg.id({ required: false }),
      projectId: t.arg.id({ required: false }),
      appIds: t.arg.idList({ required: false }),
    },
    resolve: (_r, { folderId, projectId, appIds }) =>
      bulkAppAction("redeploy", {
        folderId: folderId ? String(folderId) : null,
        projectId: projectId ? String(projectId) : null,
        appIds: appIds?.map(String) ?? null,
      }),
  }),
}));
