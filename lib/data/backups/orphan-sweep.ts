import "server-only";

import {
  and,
  eq,
  inArray,
  isNull,
  lt,
  ne,
  not,
  notExists,
  or,
} from "drizzle-orm";

import { getDb } from "../../db/client";
import {
  backups as backupsTable,
  backupRuns as backupRunsTable,
} from "../../db/schema/control-plane/backups";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { publishAppChanged } from "../../graphql/pubsub";
import { nowIso } from "../../ids";
import { activityText } from "../../i18n/activity-text";
import { dispatchAlert } from "../../notify/dispatch";
import { localized } from "../../notify/text";
import { BACKUP_RUN_MAX_MS } from "../../infra/agent-client/deadlines";
import { getDestinationWithSecretsForTeam } from "../destinations/credentials";
import { deleteManyFromDestination } from "./transport";
import { ownsArtifact } from "./copied-runs";
import { anyBackupCapableServer } from "./target-lookup";
import { formatBytes } from "./format-bytes";
import { recordActivity } from "../activity";
import { storeUpdateRunning } from "../app-store/guard";
import { userError } from "../../i18n/user-error";

const ORPHAN_ARTIFACT_KEEP_MS = 30 * 24 * 60 * 60_000;

const ORPHAN_SWEEP_BATCH = 500;

export async function sweepOrphanedBackupArtifacts(): Promise<number> {
  const orphanedTargets = and(
    isNull(backupRunsTable.appId),
    isNull(backupRunsTable.databaseId),
  );

  // Stamped when first seen orphaned and acted on only once the stamp is old - nothing goes today.
  await getDb()
    .update(backupRunsTable)
    .set({ orphanedAt: nowIso() })
    .where(and(orphanedTargets, isNull(backupRunsTable.orphanedAt)));

  const cutoff = new Date(Date.now() - ORPHAN_ARTIFACT_KEEP_MS).toISOString();
  // Deleted: no App or database has its id any more, so it goes now. Moved to another team: the keep window.
  const targetGone = and(
    notExists(
      getDb()
        .select({ id: appsTable.id })
        .from(appsTable)
        .where(eq(appsTable.id, backupRunsTable.targetId)),
    ),
    notExists(
      getDb()
        .select({ id: databasesTable.id })
        .from(databasesTable)
        .where(eq(databasesTable.id, backupRunsTable.targetId)),
    ),
  );
  const orphaned = await getDb()
    .select()
    .from(backupRunsTable)
    .where(
      and(
        orphanedTargets,
        ne(backupRunsTable.status, "running"),
        or(lt(backupRunsTable.orphanedAt, cutoff), targetGone),
      ),
    )
    .orderBy(backupRunsTable.orphanedAt)
    .limit(ORPHAN_SWEEP_BATCH);
  if (orphaned.length === 0) return 0;

  const byDestination = new Map<string, typeof orphaned>();
  for (const r of orphaned) {
    const key = `${r.teamId} ${r.destinationId}`;
    byDestination.set(key, [...(byDestination.get(key) ?? []), r]);
  }

  let reclaimed = 0;
  const removedByTeam = new Map<string, typeof orphaned>();
  for (const [key, runs] of byDestination) {
    const [teamId, destinationId] = key.split(" ") as [string, string];
    const removable = new Set(
      runs.filter((r) => !ownsArtifact(r)).map((r) => r.id),
    );
    const withArtifacts = runs.filter(ownsArtifact);
    if (withArtifacts.length > 0) {
      try {
        const creds = await getDestinationWithSecretsForTeam(
          teamId,
          destinationId,
        );
        const via =
          creds.destination.serverId ?? (await anyBackupCapableServer(teamId));
        if (!via) {
          console.warn(
            `[backups] orphan sweep found no server able to reach destination ` +
              `${destinationId}; will retry`,
          );
          continue;
        }
        const results = await deleteManyFromDestination(
          creds,
          via,
          withArtifacts.map((r) => ({ key: r.objectKey })),
        );
        results.forEach((res, i) => {
          if (!res.ok) return;
          removable.add(withArtifacts[i]!.id);
          reclaimed += res.deleted;
        });
      } catch (e) {
        console.warn(
          `[backups] orphan sweep could not reach destination ${destinationId}: ` +
            `${e instanceof Error ? e.message : String(e)} (will retry)`,
        );
      }
    }
    if (removable.size > 0)
      await getDb()
        .delete(backupRunsTable)
        .where(inArray(backupRunsTable.id, [...removable]));
    const gone = withArtifacts.filter((r) => removable.has(r.id));
    if (gone.length > 0)
      removedByTeam.set(teamId, [
        ...(removedByTeam.get(teamId) ?? []),
        ...gone,
      ]);
  }
  for (const [teamId, gone] of removedByTeam) {
    const bytes = gone.reduce((n, r) => n + r.sizeBytes, 0);
    await recordActivity(
      "backup",
      activityText("backups.orphansDeleted", {
        count: gone.length,
        size: formatBytes(bytes),
      }),
      "Deplo",
      null,
      teamId,
    );
  }
  if (reclaimed > 0)
    console.log(
      `[deplo] reclaimed ${reclaimed} backup artifact(s) of deleted targets`,
    );
  return reclaimed;
}

// DERIVED from the agent RPC deadline: two independent numbers once declared a live run dead.
const RUN_ORPHAN_AFTER_MS = BACKUP_RUN_MAX_MS;

/** `atBoot`: a backup lives in the panel's own process too, so none older than this one has anybody behind it. */
export async function reconcileInFlightBackupRuns(
  atBoot = false,
): Promise<number> {
  const cutoffIso = new Date(
    Date.now() - (atBoot ? 0 : RUN_ORPHAN_AFTER_MS),
  ).toISOString();
  const finishedAt = nowIso();
  const reconciled = await getDb().transaction(async (tx) => {
    const flipped = await tx
      .update(backupRunsTable)
      .set({
        status: "failed",
        error: userError("backups.run.interrupted").message,
        finishedAt,
      })
      .where(
        and(
          eq(backupRunsTable.status, "running"),
          lt(backupRunsTable.startedAt, cutoffIso),
        ),
      )
      .returning({
        backupId: backupRunsTable.backupId,
        teamId: backupRunsTable.teamId,
      });

    const orphanedBackupIds = [
      ...new Set(
        flipped.map((r) => r.backupId).filter((id): id is string => !!id),
      ),
    ];
    if (orphanedBackupIds.length > 0) {
      await tx
        .update(backupsTable)
        .set({ lastStatus: "failed" })
        .where(
          and(
            eq(backupsTable.lastStatus, "running"),
            inArray(backupsTable.id, orphanedBackupIds),
          ),
        );
    }
    return flipped;
  });
  if (reconciled.length > 0) {
    const perTeam = new Map<string, number>();
    for (const r of reconciled)
      if (r.teamId) perTeam.set(r.teamId, (perTeam.get(r.teamId) ?? 0) + 1);
    for (const [teamId, n] of perTeam)
      dispatchAlert({
        teamId,
        key: "backup_failed",
        ...localized((t) => ({
          title: t("backups.interrupted.title", { count: n }),
          body: t("backups.interrupted.body"),
        })),
        path: "/storage",
      });
    console.warn(
      `[deplo] reconciled ${reconciled.length} interrupted backup run(s) to failed`,
    );
  }
  return reconciled.length;
}

/** At boot: a restore lives in the panel's own process, so one still marked running has nobody behind it. An App Store update is taken back by its own recovery. */
export async function reconcileInterruptedRestores(): Promise<number> {
  const cut = await getDb()
    .update(appsTable)
    .set({ status: "error", updatedAt: nowIso() })
    .where(and(eq(appsTable.status, "restoring"), not(storeUpdateRunning)))
    .returning({
      id: appsTable.id,
      name: appsTable.name,
      teamId: appsTable.teamId,
    });
  for (const app of cut) {
    publishAppChanged(app.id);
    await recordActivity(
      "backup",
      activityText("backups.restoreInterrupted", { name: app.name }),
      "Deplo",
      app.id,
      app.teamId,
    );
    dispatchAlert({
      teamId: app.teamId,
      key: "restore_failed",
      ...localized((t) => ({
        title: t("backups.restoreFailed", { label: app.name }),
        body: t("backups.restoreInterrupted"),
      })),
      path: "/storage",
      appId: app.id,
    });
  }
  return cut.length;
}
