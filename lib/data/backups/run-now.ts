import "server-only";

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
import { executeBackup, PauseMissedError } from "./execute-backup";
import { MAX_RUNS_PER_TARGET } from "./retention";
import type { Backup, BackupRun, BackupTargetKind } from "../../types/backup";
import { userError } from "../../i18n/user-error";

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

/** Answers whether the run missed its pause and asks to be tried again; never throws. */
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
    });
  } catch (e) {
    return e instanceof PauseMissedError;
  }
  return false;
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
