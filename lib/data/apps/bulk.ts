import "server-only";

import { and, eq, inArray, or } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { folders as foldersTable } from "../../db/schema/control-plane/projects";
import { requireMembership } from "../../membership";
import { inAppScope } from "../../auth/request-context";
import { hasPendingLock } from "../keyed-mutex";
import { appCapabilitiesForTeam } from "../node-access";
import { descendantFolderIds } from "../folders";
import { redeploy } from "../deployments/stack-actions";
import { mapLimit } from "../../utils";
import { startAppsDelete } from "./delete";
import {
  teamGoesWithout,
  type LeavingOptions,
} from "../team-lifecycle/empty-team";
import { errMsg, startApp, stopApp } from "./lifecycle";
import { userError } from "../../i18n/user-error";

export type AppScope = {
  folderId?: string | null;
  projectId?: string | null;
  appIds?: string[] | null;
};

async function appsInScope(
  teamId: string,
  scope: AppScope,
): Promise<
  {
    id: string;
    folderId: string | null;
    projectId: string | null;
    environmentId: string | null;
  }[]
> {
  const cols = {
    id: appsTable.id,
    folderId: appsTable.folderId,
    projectId: appsTable.projectId,
    environmentId: appsTable.environmentId,
  };
  if (scope.appIds?.length) {
    return getDb()
      .select(cols)
      .from(appsTable)
      .where(
        and(eq(appsTable.teamId, teamId), inArray(appsTable.id, scope.appIds)),
      );
  }
  if (!scope.folderId && !scope.projectId) throw userError("apps.pickScope");
  const tree = await getDb()
    .select({
      id: foldersTable.id,
      parentId: foldersTable.parentId,
      projectId: foldersTable.projectId,
    })
    .from(foldersTable)
    .where(eq(foldersTable.teamId, teamId));

  const folderIds = scope.folderId
    ? [...descendantFolderIds(scope.folderId, tree)]
    : tree
        .filter((f) => f.projectId === scope.projectId)
        .flatMap((f) => [...descendantFolderIds(f.id, tree)]);
  return getDb()
    .select(cols)
    .from(appsTable)
    .where(
      and(
        eq(appsTable.teamId, teamId),
        scope.folderId
          ? inArray(appsTable.folderId, folderIds)
          : folderIds.length > 0
            ? or(
                eq(appsTable.projectId, scope.projectId!),
                inArray(appsTable.folderId, folderIds),
              )
            : eq(appsTable.projectId, scope.projectId!),
      ),
    );
}

/** Whether the active team goes too if all of these are deleted with every App in them. */
export async function deletingEmptiesTeam(what: {
  appIds?: string[];
  folderIds?: string[];
  projectIds?: string[];
}): Promise<boolean> {
  const { teamId } = (await requireMembership()).membership;
  const scopes: AppScope[] = [
    ...(what.appIds?.length ? [{ appIds: what.appIds }] : []),
    ...(what.folderIds ?? []).map((folderId) => ({ folderId })),
    ...(what.projectIds ?? []).map((projectId) => ({ projectId })),
  ];
  const rows = await Promise.all(scopes.map((s) => appsInScope(teamId, s)));
  return teamGoesWithout(
    teamId,
    rows.flat().map((r) => r.id),
  );
}

export async function deleteAppsIn(
  scope: AppScope,
  opts: LeavingOptions,
): Promise<number> {
  const { membership } = await requireMembership();
  const rows = await appsInScope(membership.teamId, scope);
  if (rows.length === 0) return 0;
  return startAppsDelete(
    rows.map((r) => r.id),
    opts,
  );
}

/** A restart stops the App first, and its start then waits for the whole build with the App down. */
async function assertNotDeploying(id: string): Promise<void> {
  const [app] = await getDb()
    .select({ name: appsTable.name, status: appsTable.status })
    .from(appsTable)
    .where(eq(appsTable.id, id))
    .limit(1);
  if (
    app &&
    (app.status === "queued" ||
      app.status === "building" ||
      hasPendingLock(`app-lifecycle:${id}`))
  )
    throw userError("apps.lifecycle.deploying", { app: app.name });
}

export type BulkAppAction = "start" | "stop" | "restart" | "redeploy";

export async function bulkAppAction(
  action: BulkAppAction,
  scope: AppScope,
): Promise<{ ok: number; failed: number; error: string | null }> {
  const { membership } = await requireMembership();
  const teamId = membership.teamId;

  const rows = await appsInScope(teamId, scope);

  const scoped = rows.filter((p) => inAppScope(p));
  const reach = await appCapabilitiesForTeam(
    teamId,
    scoped.map((p) => ({
      id: p.id,
      folderId: p.folderId ?? null,
      projectId: p.projectId ?? null,
      environmentId: p.environmentId ?? null,
    })),
  );
  const targets = scoped
    .filter((p) => (reach.get(p.id)?.length ?? 0) > 0)
    .map((p) => p.id);

  let ok = 0;
  let failed = 0;
  let error: string | null = null;
  await mapLimit(targets, 4, async (id) => {
    try {
      if (action === "redeploy") await redeploy(id);
      else {
        if (action === "restart") await assertNotDeploying(id);
        if (action !== "start") await stopApp(id);
        if (action !== "stop") await startApp(id);
      }
      ok++;
    } catch (e) {
      failed++;
      error ??= errMsg(e);
    }
  });
  return { ok, failed, error };
}
