import "server-only";

import { assembleBackupRun } from "./rows";
import { actorName } from "../../auth/current-user";
import { requireMembership } from "../../membership";
import { recordActivity } from "../activity";
import { loadAppGraph } from "../app-graph-load";
import {
  notItsOwn,
  publishedAmong,
  stopIfStillOn,
  waitFor,
} from "../ip-pool/foreign";
import { withKeyedLock } from "../keyed-mutex";
import {
  assertNoBackupStarting,
  assertNotAlreadyBackingUp,
} from "./execute-backup";
import { dispatchAlert } from "../../notify/dispatch";
import { localized } from "../../notify/text";
import { setAppStatus } from "../apps/lifecycle";
import { mapBackupUnsupported } from "../../infra/agent-client/errors";
import { getDestinationWithSecretsForTeam } from "../destinations/credentials";
import { restoreFromDestination } from "./transport";
import { requireBackupCapability } from "./target-access";
import { resolveTarget, labeledTarget } from "./target-descriptor";
import { assertNotPausedForMove } from "../deplo-move/source-guard";
import { assertTeamWritable } from "../team-lifecycle/bounds";
import { stopIfSuspended } from "../team-lifecycle/suspension";
import { userError } from "../../i18n/user-error";
import { activityText } from "../../i18n/activity-text";
import { teamBackupRun } from "./target-lookup";
import { assertNotStoreUpdating } from "../app-store/guard";
import { beforeRestore } from "../app-store/restore";

export async function restoreBackup(
  runId: string,
  /** Told once every check has passed, for a caller that does not wait for the end. */
  onStarted?: () => void,
): Promise<void> {
  const { membership } = await requireMembership();
  const teamId = membership.teamId;
  const actor = await actorName();

  const row = await teamBackupRun(runId, teamId);
  if (!row) throw userError("backups.runNotFound");
  const run = assembleBackupRun(row);
  if (run.status !== "success") throw userError("backups.notRestorable");
  await requireBackupCapability(run, "restore_backups");
  await assertTeamWritable(teamId, run.appId);
  if (run.targetKind === "app" && run.appId)
    await assertNotPausedForMove("app", run.appId);
  if (run.targetKind === "database" && run.databaseId)
    await assertNotPausedForMove("database", run.databaseId);

  if (run.targetId) await assertNotAlreadyBackingUp(teamId, run.targetId);

  const creds = await getDestinationWithSecretsForTeam(
    teamId,
    run.destinationId,
  );
  let failure: string | null = null;
  const lifecycle = async <T>(fn: () => Promise<T>): Promise<T> =>
    run.targetKind === "app" && run.appId
      ? withKeyedLock(`app-lifecycle:${run.appId}`, fn)
      : run.databaseId
        ? withKeyedLock(run.databaseId, fn)
        : fn();
  // Held so a backup of the same target refuses to start until it is done.
  const withLifecycleLock = <T>(fn: () => Promise<T>): Promise<T> =>
    withKeyedLock(`restore:${run.targetId}`, () => lifecycle(fn));
  onStarted?.();
  let target!: Awaited<ReturnType<typeof resolveTarget>>;
  await withLifecycleLock(async () => {
    if (run.targetId) await assertNoBackupStarting(teamId, run.targetId);
    target = await resolveTarget(
      teamId,
      run.targetKind,
      run.databaseId,
      run.appId,
    );
    if (run.appId)
      await assertNotStoreUpdating(
        { id: run.appId, name: target.label },
        undefined,
        true,
      );
    // Read before the data is touched: an App Store that does not answer refuses the restore.
    const installItsRelease =
      run.appId && (await beforeRestore(run.appId, row.storeRelease));
    try {
      if (run.targetKind === "app" && target.appId)
        await setAppStatus(target.appId, "restoring");
      const result = await restoreFromDestination(
        creds,
        {
          serverId: target.serverId,
          kind: run.targetKind,
          database: target.database,
          project: target.project,
        },
        run.objectKey,
        run.sha256 ?? "",
      );
      if (!result.ok)
        failure = result.error || userError("backups.restore.failed").message;
      // Before anything renders the stack again: the newer release must not start on the older data.
      else if (installItsRelease) await installItsRelease();
    } catch (e) {
      failure = (mapBackupUnsupported(e) as Error).message;
    } finally {
      if (run.targetKind === "app" && target.appId)
        await setAppStatus(target.appId, failure ? "error" : "active");
    }
  });

  if (run.targetKind === "app" && target.appId)
    await settleRestored(target.appId, failure === null);
  await stopRestored(teamId, target);

  const what = labeledTarget(run.targetKind, target.label);
  await recordActivity(
    "backup",
    failure
      ? activityText("backups.restoreFailed", { ...what, error: failure })
      : activityText("backups.restored", what),
    actor,
    target.appId,
    teamId,
    null,
    target.databaseId,
  );
  dispatchAlert({
    teamId,
    key: failure ? "restore_failed" : "restore_succeeded",
    ...localized((t) =>
      failure
        ? {
            title: t("backups.restoreFailed", { label: target.label }),
            body: failure,
          }
        : {
            title: t("backups.restored.title", { label: target.label }),
            body: t("backups.restored.body"),
          },
    ),
    path: "/storage",
    appId: target.appId,
  });
  if (failure) throw new Error(failure);
}

/** Its team or App was suspended while the restore ran, and the restore brought it up. */
export async function stopRestored(
  teamId: string,
  t: { appId: string | null; databaseId: string | null },
): Promise<void> {
  const id = t.appId ?? t.databaseId;
  if (!id) return;
  await stopIfSuspended(teamId, {
    kind: t.appId ? "app" : "database",
    id,
  });
}

/** The agent brought the backed-up stack up, on the ports it had then: this puts it on what the App has now. */
export async function settleRestored(
  appId: string,
  restored: boolean,
): Promise<void> {
  const app = await loadAppGraph(appId);
  if (!app) return;
  const foreign = await publishedAmong(app.slug, await notItsOwn(app));
  await waitFor("app", appId, foreign);
  if (restored) {
    const { rerouteApp } = await import("../../deploy/build/reroute");
    await rerouteApp(appId).catch((e) => {
      console.warn(
        `[deplo] ${appId} was restored but could not be put back on its network: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
    });
  }
  await stopIfStillOn("app", appId, foreign);
}
