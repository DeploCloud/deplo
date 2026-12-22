import "server-only";

import { and, desc, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import {
  backups as backupsTable,
  backupRuns as backupRunsTable,
} from "../../db/schema/control-plane/backups";
import { assembleBackup, assembleBackupRun } from "../backup-rows";
import { requireActiveTeamId } from "../../membership";
import { backupTargetInScope } from "./target-access";
import type { Backup, BackupRun, BackupRunStatus } from "../../types/backup";

export async function listBackupRuns(filter: {
  appId?: string;
  databaseId?: string;
  limit?: number;
  offset?: number;
}): Promise<BackupRun[]> {
  const teamId = await requireActiveTeamId();
  if (
    !(await backupTargetInScope(
      filter.appId ? "app" : "database",
      filter.appId ?? filter.databaseId ?? "",
    ))
  )
    return [];
  const targetWhere = filter.appId
    ? eq(backupRunsTable.appId, filter.appId)
    : filter.databaseId
      ? eq(backupRunsTable.databaseId, filter.databaseId)
      : null;
  if (!targetWhere) return [];
  let q = getDb()
    .select()
    .from(backupRunsTable)
    .where(and(eq(backupRunsTable.teamId, teamId), targetWhere))
    .orderBy(desc(backupRunsTable.startedAt), desc(backupRunsTable.seq))
    .$dynamic();
  if (filter.limit != null)
    q = q.limit(Math.min(Math.max(filter.limit, 1), 1000));
  if (filter.offset) q = q.offset(Math.max(filter.offset, 0));
  return (await q).map(assembleBackupRun);
}

/** Whether one backup of the active team is an app's; false also when there is no such backup. */
export async function isAppBackupRun(runId: string): Promise<boolean> {
  const teamId = await requireActiveTeamId();
  const [run] = await getDb()
    .select({ kind: backupRunsTable.targetKind })
    .from(backupRunsTable)
    .where(
      and(eq(backupRunsTable.id, runId), eq(backupRunsTable.teamId, teamId)),
    );
  return run?.kind === "app";
}

export interface DatabaseBackupSummary {
  schedules: Backup[];
  lastRunAt: string | null;
  lastStatus: BackupRunStatus | null;
}

export async function getDatabaseBackupSummary(
  databaseId: string,
): Promise<DatabaseBackupSummary> {
  const empty: DatabaseBackupSummary = {
    schedules: [],
    lastRunAt: null,
    lastStatus: null,
  };
  const teamId = await requireActiveTeamId();
  if (!(await backupTargetInScope("database", databaseId))) return empty;

  const db = getDb();
  const [scheduleRows, runRows] = await Promise.all([
    db
      .select()
      .from(backupsTable)
      .where(
        and(
          eq(backupsTable.teamId, teamId),
          eq(backupsTable.databaseId, databaseId),
        ),
      )
      .orderBy(desc(backupsTable.createdAt)),
    db
      .select()
      .from(backupRunsTable)
      .where(
        and(
          eq(backupRunsTable.teamId, teamId),
          eq(backupRunsTable.databaseId, databaseId),
        ),
      )
      .orderBy(desc(backupRunsTable.startedAt), desc(backupRunsTable.seq))
      .limit(1),
  ]);

  const last = runRows[0];
  return {
    schedules: scheduleRows.map(assembleBackup),
    lastRunAt: last?.startedAt ?? null,
    lastStatus: (last?.status as BackupRunStatus | undefined) ?? null,
  };
}
