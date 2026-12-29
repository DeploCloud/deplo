import "server-only";

import { eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { actorName } from "../../auth/current-user";
import {
  reachesWholeTeam,
  requireCapability,
  requireMembership,
} from "../../membership";
import { requireAppCapability } from "../node-access";
import { loadTeamApp } from "../app-graph-load";
import { databaseFor, destinationExists, loadBackup } from "./target-lookup";
import { requireBackupCapability } from "./target-access";
import {
  executeBackup,
  PauseMissedError,
  TargetDownError,
} from "./execute-backup";
import { MAX_RUNS_PER_TARGET } from "./retention";
import type { Backup, BackupRun, BackupTargetKind } from "../../types/backup";
import { activityText } from "../../i18n/activity-text";
import { UserError, userError } from "../../i18n/user-error";
import { dispatchAlert } from "../../notify/dispatch";
import { localized } from "../../notify/text";
import { saySkippedOnce } from "./live-copy";
import { targetLabel } from "./target-descriptor";

type OnStarted = (runId: string) => void;

export async function runBackup(
  id: string,
  onStarted?: OnStarted,
): Promise<void> {
  const { membership } = await requireMembership();
  const teamId = membership.teamId;
  const actor = await actorName();
  const b = await loadBackup(id, teamId);
  if (!b) throw userError("notFound");
  await requireBackupCapability(b, "manage_backups");
  await executeBackup(teamId, actor, {
    backupId: b.id,
    kind: b.targetKind,
    databaseId: b.databaseId,
    appId: b.appId,
    destinationId: b.destinationId,
    retentionCount: b.retentionCount,
    onStarted,
  });
}

/** Answers whether the run asks to be tried again: it missed its pause, or its App was being updated. Never throws. */
export async function runScheduledBackup(
  backup: Backup,
  opts: { secondTry?: boolean } = {},
): Promise<boolean> {
  try {
    await executeBackup(backup.teamId, "Scheduler", {
      backupId: backup.id,
      kind: backup.targetKind,
      databaseId: backup.databaseId,
      appId: backup.appId,
      destinationId: backup.destinationId,
      retentionCount: backup.retentionCount,
      retryMissedPause: !opts.secondTry,
      secondTry: opts.secondTry,
      scheduled: true,
    });
  } catch (e) {
    if (
      e instanceof UserError &&
      (e.key === "backups.alreadyRunning" ||
        e.key === "backups.restore.running")
    )
      await alertMissed(
        backup,
        e.key === "backups.restore.running" ? "restore" : "backup",
      );
    if (e instanceof TargetDownError) {
      if (await stoppedOnPurpose(backup))
        await saySkippedOnce(backup.teamId, backup, "Scheduler", e.text);
      else await alertMissed(backup, "down");
    }
    return (
      e instanceof PauseMissedError ||
      (e instanceof UserError && e.key === "apps.store.updating")
    );
  }
  return false;
}

/** A person stopped it, or never started it: a skip is what they expect. */
async function stoppedOnPurpose(b: Backup): Promise<boolean> {
  const table = b.targetKind === "app" ? appsTable : databasesTable;
  const [row] = await getDb()
    .select({ status: table.status })
    .from(table)
    .where(eq(table.id, b.appId ?? b.databaseId ?? ""));
  return !row || ["idle", "stopping", "stopped"].includes(row.status);
}

/** Its minute came while the target was down or something else held it: nothing was kept and no run says so. */
async function alertMissed(
  b: Backup,
  why: "down" | "restore" | "backup",
): Promise<void> {
  const label = await targetLabel(
    b.teamId,
    b.targetKind,
    b.databaseId,
    b.appId,
  );
  const saidNow = await saySkippedOnce(
    b.teamId,
    b,
    "Scheduler",
    activityText("backups.missed", { target: label, why }),
  );
  if (!saidNow) return;
  dispatchAlert({
    teamId: b.teamId,
    key: "backup_failed",
    ...localized((t) => ({
      title: t("backups.missed.title", { label }),
      body: t("backups.missed.body", { why }),
    })),
    path: "/storage",
    appId: b.appId,
  });
}

async function runAdHocBackup(
  kind: BackupTargetKind,
  targetId: string,
  destinationId: string,
  onStarted?: OnStarted,
): Promise<BackupRun> {
  const { membership } =
    kind === "app"
      ? await requireAppCapability(targetId, "manage_backups")
      : await requireCapability("manage_backups");
  const teamId = membership.teamId;
  const actor = await actorName();
  if (kind === "app") {
    if (!(await loadTeamApp(targetId, teamId)))
      throw userError("apps.notFound");
  } else if (
    !(await reachesWholeTeam()) ||
    !(await databaseFor(targetId, teamId))
  ) {
    throw userError("databases.notFound");
  }
  if (!(await destinationExists(destinationId, teamId)))
    throw userError("backups.destinationRequired");
  return executeBackup(teamId, actor, {
    backupId: null,
    kind,
    databaseId: kind === "database" ? targetId : null,
    appId: kind === "app" ? targetId : null,
    destinationId,
    retentionCount: MAX_RUNS_PER_TARGET,
    onStarted,
  });
}

export function runAppBackup(
  appId: string,
  destinationId: string,
  onStarted?: OnStarted,
): Promise<BackupRun> {
  return runAdHocBackup("app", appId, destinationId, onStarted);
}

export function runDatabaseBackup(
  databaseId: string,
  destinationId: string,
  onStarted?: OnStarted,
): Promise<BackupRun> {
  return runAdHocBackup("database", databaseId, destinationId, onStarted);
}
