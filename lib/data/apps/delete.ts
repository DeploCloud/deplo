import "server-only";

import { and, eq, inArray, isNotNull, isNull, lte } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { actorName } from "../../auth/current-user";
import { nowIso } from "../../ids";
import { requireMembership } from "../../membership";
import { getServerById, listAllServers } from "../servers/roster";
import { inAppScope } from "../../auth/request-context";
import { loadAppGraph, loadAppsByIds } from "../app-graph-load";
import { requireAppCapability } from "../node-access";
import { withKeyedLock } from "../keyed-mutex";
import { destroyPreviewsForApp } from "../../deploy/preview-lifecycle/close";
import { removeUploads } from "../../deploy/upload";
import { appOwnVolumeNames } from "../backups/project-descriptor";
import { sweepSupersededAppImages } from "../docker-cleanup/deploy-sweep";
import { releaseOrphanAddresses } from "../ip-pool/orphans";
import { teardownOrQueue } from "../teardown-queue";
import { tellStateChanged } from "../../notify/dispatch";
import { recordActivity } from "../activity";
import { deleteStoreCopies } from "../app-store/copy";
import { activityText } from "../../i18n/activity-text";
import {
  deleteBackupsWithTarget,
  removeTargetBackups,
} from "../backups/artifact-delete";
import { cancelBackupsOfDeleted } from "../backups/execute-backup";
import { mapLimit } from "../../utils";
import { leftStacksOf } from "./left-stacks";
import { errMsg } from "./lifecycle";
import { stopInFlight } from "../team-lifecycle/running";
import type { App } from "../../types/app";
import { deleteReleasedDns, takeAppDns } from "../dns-providers/provision";
import { userError } from "../../i18n/user-error";
import {
  deleteTeamIfEmpty,
  takingAppsOut,
  type LeavingOptions,
} from "../team-lifecycle/empty-team";
import { announceLeftoverBackups } from "../teams/backup-sweeps";

// The point of no return: from here every gate refuses the app, and nothing ever clears the stamp.
async function markAppsDeleting(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await getDb()
    .update(appsTable)
    .set({ deletingAt: nowIso() })
    .where(inArray(appsTable.id, ids));
  for (const id of ids) await cancelBackupsOfDeleted(id);
  // A running deploy holds the app's lifecycle lock, so the teardown would wait for its build to end.
  await stopInFlight(ids);
}

async function beginAppDelete(
  id: string,
  opts: LeavingOptions,
): Promise<{ project: App; actor: string }> {
  const { membership } = await requireAppCapability(id, "delete_apps", {
    whileStuck: true,
  });
  const by = await actorName();
  const project = await loadAppGraph(id);
  if (!project || project.teamId !== membership.teamId)
    throw userError("apps.notFound");
  await takingAppsOut(project.teamId, [id], opts, async () => {
    // Before the point of no return: a backup that cannot be deleted keeps the app.
    await deleteBackupsWithTarget({ kind: "app", targetId: id });
    await markAppsDeleting([id]);
  });
  return { project, actor: by };
}

/**
 * Ungated, for a closure due by `closingBy`: claimed in its own transaction, then its backups go; `destroyApp` follows.
 * A backup that cannot be deleted is left behind and announced, as a team closure does (operator, 2026-12-25).
 */
export async function beginAppPurge(
  id: string,
  closingBy: Date,
): Promise<App | null> {
  // A cancel on another process lands between any two reads, so only the row lock settles it.
  const claimed = await getDb().transaction(async (tx) => {
    const [due] = await tx
      .select({ deletingAt: appsTable.deletingAt })
      .from(appsTable)
      .where(
        and(
          eq(appsTable.id, id),
          lte(appsTable.terminateAfter, closingBy.toISOString()),
        ),
      )
      .for("update");
    if (!due) return false;
    if (!due.deletingAt)
      await tx
        .update(appsTable)
        .set({ deletingAt: nowIso() })
        .where(eq(appsTable.id, id));
    return true;
  });
  const project = claimed ? await loadAppGraph(id) : null;
  if (!project) return null;
  const leftovers = await removeTargetBackups(
    project.teamId,
    { kind: "app", targetId: id },
    { leaveLeftovers: true },
  );
  for (const left of leftovers)
    announceLeftoverBackups("app-closure", left, "app");
  return project;
}

/**
 * Every server that may hold any of it: where it runs, and where a move left it. A server that does not answer has
 * it queued, and done once it answers.
 */
async function tearDownEverywhere(project: App): Promise<boolean> {
  const reclaimVolumes = appOwnVolumeNames(project);
  const on = (serverId: string) =>
    teardownOrQueue({
      serverId,
      deployKey: project.slug,
      projectLabel: project.id,
      label: project.name,
      teamId: project.teamId,
      reclaimVolumes,
    });
  const others = await leftStacksOf([project]);
  const ok = await on(project.serverId);
  // On the queue whatever its server answers: past the App's row nothing else names that stack.
  for (const { serverId } of others) await on(serverId);
  return ok;
}

// Previews FIRST: the row DELETE cascades them away, and with them the only record those containers exist.
async function removeApp(
  project: App,
  tearDown: () => Promise<boolean>,
): Promise<{ ok: boolean; missed: string[] }> {
  const id = project.id;
  const missed: string[] = [];
  const note = (what: string) => (e: unknown) => {
    missed.push(`${what} (${errMsg(e)})`);
  };
  await destroyPreviewsForApp(id).catch(note("its previews"));
  const ok = await tearDown();
  await removeUploads(id).catch(note("its uploaded code"));
  await deleteStoreCopies(id).catch(note("the copy kept by its last update"));
  const heldDns = await takeAppDns([id]).catch((e) => {
    note("its DNS records")(e);
    return [];
  });
  await getDb().delete(appsTable).where(eq(appsTable.id, id));
  tellStateChanged(project.teamId, id);
  const dns = await deleteReleasedDns(heldDns).catch((e) => errMsg(e));
  if (dns) missed.push(dns);
  return { ok, missed };
}

// A leftover goes in Activity, where the team sees it, not only in the panel's log.
async function reportMissed(
  project: App,
  missed: string[],
  actor: string,
): Promise<void> {
  if (missed.length === 0) return;
  await recordActivity(
    "app",
    activityText("apps.deletedMissed", {
      app: project.name,
      missed: missed.join("; "),
    }),
    actor,
    null,
    project.teamId,
  );
}

export async function destroyApp(project: App, actor: string): Promise<void> {
  const id = project.id;

  const { ok: tornDown, missed } = await withKeyedLock(
    `app-lifecycle:${id}`,
    () => removeApp(project, () => tearDownEverywhere(project)),
  );
  void sweepSupersededAppImages(project.serverId);
  await reportMissed(project, missed, actor);
  const server = await getServerById(project.serverId);
  if (!tornDown) {
    await recordActivity(
      "app",
      activityText("apps.deletedUnreachable", {
        app: project.name,
        server: server?.name ?? project.serverId,
      }),
      actor,
      null,
      project.teamId,
    );
  }
  await recordActivity(
    "app",
    activityText("apps.deleted", { app: project.name }),
    actor,
    null,
    project.teamId,
  );
  await releaseOrphanAddresses();
  await deleteTeamIfEmpty(project.teamId);
}

export async function deleteApp(
  id: string,
  opts: LeavingOptions = {},
): Promise<void> {
  const { project, actor } = await beginAppDelete(id, opts);
  await destroyApp(project, actor);
}

export async function startAppDelete(
  id: string,
  opts: LeavingOptions = {},
): Promise<void> {
  const { project, actor } = await beginAppDelete(id, opts);
  void destroyApp(project, actor).catch((e) =>
    console.error(
      `[deplo] delete of ${project.name} did not finish:`,
      errMsg(e),
    ),
  );
}

export async function deleteApps(
  ids: string[],
  opts: LeavingOptions = {},
): Promise<number> {
  const { apps, actor } = await beginAppsDelete(ids, opts);
  if (apps.length === 0) return 0;
  await destroyApps(apps, actor);
  return apps.length;
}

export async function startAppsDelete(
  ids: string[],
  opts: LeavingOptions = {},
): Promise<number> {
  const { apps, actor } = await beginAppsDelete(ids, opts);
  if (apps.length === 0) return 0;
  void destroyApps(apps, actor).catch((e) =>
    console.error("[deplo] bulk delete did not finish:", errMsg(e)),
  );
  return apps.length;
}

async function beginAppsDelete(
  ids: string[],
  opts: LeavingOptions,
): Promise<{ apps: App[]; actor: string }> {
  const { membership } = await requireMembership();
  const by = await actorName();
  const idSet = [...new Set(ids)];
  const apps = (await loadAppsByIds(idSet)).filter(
    (p) => p.teamId === membership.teamId && inAppScope(p) && !p.deletingAt,
  );
  if (apps.length === 0) return { apps, actor: by };

  for (const p of apps) {
    // Gate EACH app on its own node (ADR-0016): a bulk delete is not a way around per-folder access.
    await requireAppCapability(p.id, "delete_apps", { whileStuck: true });
  }
  const leaving = apps.map((p) => p.id);
  await takingAppsOut(membership.teamId, leaving, opts, () =>
    markAppsDeleting(leaving),
  );
  return { apps, actor: by };
}

async function destroyApps(apps: App[], actor: string): Promise<void> {
  const serversById = new Map(
    (await listAllServers()).map((s) => [s.id, s] as const),
  );
  const unreachable: string[] = [];
  await mapLimit(apps, 4, async (project) => {
    const tornDown = await withKeyedLock(
      `app-lifecycle:${project.id}`,
      async () => {
        const done = await removeApp(project, () =>
          tearDownEverywhere(project).catch(() => false),
        );
        await reportMissed(project, done.missed, actor);
        return done.ok;
      },
    );
    if (!tornDown) {
      const server = serversById.get(project.serverId);
      unreachable.push(`${project.name} (${server?.name ?? "its server"})`);
    }
  });
  for (const serverId of new Set(apps.map((a) => a.serverId)))
    void sweepSupersededAppImages(serverId);

  await recordActivity(
    "app",
    activityText("apps.deletedMany", { count: apps.length }),
    actor,
    null,
    apps[0]!.teamId,
  );
  if (unreachable.length) {
    await recordActivity(
      "app",
      activityText("apps.teardownRetry", { apps: unreachable.join(", ") }),
      actor,
      null,
      apps[0]!.teamId,
    );
  }
  await releaseOrphanAddresses();
  await deleteTeamIfEmpty(apps[0]!.teamId);
}

export async function resumeAppDeletes(): Promise<void> {
  const rows = await getDb()
    .select({ id: appsTable.id })
    .from(appsTable)
    // A closure is the lifecycle sweep's to finish: its backups go first.
    .where(
      and(isNotNull(appsTable.deletingAt), isNull(appsTable.terminateAfter)),
    );
  for (const { id } of rows) {
    const project = await loadAppGraph(id);
    if (!project) continue;
    await destroyApp(project, "Deplo").catch((e) =>
      console.error(
        `[deplo] could not finish deleting ${project.name}:`,
        errMsg(e),
      ),
    );
  }
}
