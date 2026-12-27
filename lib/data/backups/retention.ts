import "server-only";

import { and, eq, inArray, isNull } from "drizzle-orm";

import { getDb } from "../../db/client";
import { backupRuns as backupRunsTable } from "../../db/schema/control-plane/backups";
import { assembleBackupRun } from "../backup-rows";
import { getDestinationWithSecretsForTeam } from "../destinations/credentials";
import { deleteManyFromDestination } from "../backup-transport";
import { selectDoomedRuns, type RunForRetention } from "../backup-objectkey";
import { notCopied } from "./copied-runs";
import { runTargetWhere } from "./target-lookup";
import type { ResolvedTarget } from "./target-descriptor";
import type { BackupTargetKind } from "../../types/backup";

export const MAX_RUNS_PER_TARGET = 50;

export async function pruneRetention(
  teamId: string,
  target: ResolvedTarget,
  destinationId: string,
  backupId: string | null,
  keepLast: number,
): Promise<void> {
  const candidates = await loadRunsForTarget(
    teamId,
    destinationId,
    backupId,
    target.kind,
    target.kind === "database" ? target.databaseId : target.appId,
  );
  const doomed = selectDoomedRuns(candidates, {
    keepLast,
    maxRecords: Math.max(MAX_RUNS_PER_TARGET, keepLast),
  });
  if (doomed.length === 0) return;

  const removable = new Set(
    doomed
      .filter((r) => r.status !== "success" || !r.objectKey)
      .map((r) => r.id),
  );
  // A schedule that changed destination still has its older files at the first one.
  const byDestination = new Map<string, RunForRetention[]>();
  for (const r of doomed)
    if (!removable.has(r.id))
      byDestination.set(r.destinationId, [
        ...(byDestination.get(r.destinationId) ?? []),
        r,
      ]);
  for (const [from, toDelete] of byDestination) {
    try {
      const results = await deleteManyFromDestination(
        await getDestinationWithSecretsForTeam(teamId, from),
        target.serverId,
        toDelete.map((r) => ({ key: r.objectKey })),
      );
      results.forEach((res, i) => {
        const r = toDelete[i]!;
        if (res.ok) removable.add(r.id);
        else
          console.warn(
            `[backups] could not delete artifact ${r.objectKey}: ${res.error || "agent reported failure"} (will retry next prune)`,
          );
      });
    } catch (e) {
      console.warn(
        `[backups] could not delete artifacts for ${target.label}: ${e instanceof Error ? e.message : String(e)} (will retry next prune)`,
      );
    }
  }

  if (removable.size === 0) return;
  await getDb()
    .delete(backupRunsTable)
    .where(inArray(backupRunsTable.id, [...removable]));
}

export async function loadRunsForTarget(
  teamId: string,
  destinationId: string,
  backupId: string | null,
  kind: BackupTargetKind,
  targetId: string | null,
): Promise<RunForRetention[]> {
  const rows = await getDb()
    .select()
    .from(backupRunsTable)
    .where(
      and(
        eq(backupRunsTable.teamId, teamId),
        runTargetWhere(kind, targetId ?? ""),
        // Each schedule keeps its own count, wherever it wrote; manual runs (no schedule) count apart, per destination.
        backupId
          ? eq(backupRunsTable.backupId, backupId)
          : and(
              eq(backupRunsTable.destinationId, destinationId),
              isNull(backupRunsTable.backupId),
              isNull(backupRunsTable.scheduleGoneAt),
            ),
        // Copied runs are the old Deplo's history: never counted, never pruned.
        notCopied,
      ),
    );
  return rows.map((r) => ({ ...assembleBackupRun(r), seq: r.seq }));
}
