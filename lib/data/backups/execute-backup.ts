import "server-only";

import { and, eq, gt, sql } from "drizzle-orm";

import { getDb, type DbTx } from "../../db/client";
import { hasPendingLock } from "../keyed-mutex";
import { assertNotStoreUpdating } from "../app-store/guard";
import { loadStoreInstall } from "../app-store/read";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import {
  backups as backupsTable,
  backupRuns as backupRunsTable,
} from "../../db/schema/control-plane/backups";
import { assembleBackupRun, backupRunToRow } from "./rows";
import { actorName } from "../../auth/current-user";
import { newId, nowIso } from "../../ids";
import { requireMembership } from "../../membership";
import { recordActivity } from "../activity";
import { heldLabel, heldParts } from "../../backups/backup-hold";
import { dispatchAlert } from "../../notify/dispatch";
import { localized } from "../../notify/text";
import { BACKUP_RUN_MAX_MS } from "../../infra/agent-client/deadlines";
import { mapBackupUnsupported } from "../../infra/agent-client/errors";
import { backupServerOffline } from "./offline";
import { serverErrorText, unreachableMessage } from "../../infra/server-health";
import {
  destinationServerId,
  getDestinationWithSecretsForTeam,
} from "../destinations/credentials";
import {
  backupToDestination,
  deleteFromDestination,
  type BackupOutcome,
} from "./transport";
import { artifactExt, buildObjectKey } from "./objectkey";
import {
  anyBackupCapableServer,
  downloadTargetFor,
  teamBackupRun,
} from "./target-lookup";
import { requireBackupCapability } from "./target-access";
import {
  labeledTarget,
  resolveTarget,
  targetLabel,
  type ResolvedTarget,
} from "./target-descriptor";
import { MAX_RUNS_PER_TARGET, pruneRetention } from "./retention";
import { formatBytes } from "./format-bytes";
import { roomForBackup } from "./room";
import { liveCopy, nothingYetMessage, saySkippedOnce } from "./live-copy";
import {
  archiveHoldsData,
  emptyArchiveMessage,
  READ_BACK_MAX_BYTES,
} from "./empty-archive";
import type { BackupRun, BackupTargetKind } from "../../types/backup";
import { publishTeamChanged } from "../../graphql/pubsub";
import { userError } from "../../i18n/user-error";
import {
  activityText,
  namedTarget,
  translateActivity,
  type ActivityText,
} from "../../i18n/activity-text";
import { currentLocale } from "../../i18n/request-locale";

// The agent's errNoVolumeFiles, word for word (deplo-agent internal/server/backup_project.go).
export const AGENT_NO_VOLUME_FILE =
  "the App's data holds no file on this server, so its archive is not a backup";

// On globalThis: a scheduled run starts in the scheduler's bundle and is canceled from a request's (eu, 24 Nov
// 2026: a canceled scheduled backup went on copying, the cancel never reached it).
/** A scheduled backup that missed its 1 s pause: the scheduler tries it again once, later in the hour (c49). */
export class PauseMissedError extends Error {}

/** Its App or database runs nowhere, so there is nothing to back up. */
export class TargetDownError extends Error {
  constructor(readonly text: ActivityText) {
    super(translateActivity(currentLocale(), text.key, text.params));
  }
}
// "under" and "briefly" are branches of the message; a time reads the same in every language.
const heldText = (heldMs: number | null | undefined): string => {
  if (heldParts(heldMs)?.unit === "under") return "under";
  return heldLabel(heldMs)?.replace(/^App paused /, "") ?? "briefly";
};

const missedPause = (failure: string | null) =>
  !!failure?.includes("of pausing it");

const IN_FLIGHT_KEY = Symbol.for("deplo.backups.in-flight");
const inFlight = globalThis as unknown as {
  [IN_FLIGHT_KEY]?: Map<string, AbortController>;
};
export const backupRunsInFlight = (inFlight[IN_FLIGHT_KEY] ??= new Map<
  string,
  AbortController
>());

// Read from the ROW, not from memory: two runs seconds apart once tarred one 61 GB volume in parallel.
export async function assertNotAlreadyBackingUp(
  teamId: string,
  targetId: string,
  db: DbTx | ReturnType<typeof getDb> = getDb(),
): Promise<void> {
  const [busy] = await db
    .select({ id: backupRunsTable.id })
    .from(backupRunsTable)
    .where(
      and(
        eq(backupRunsTable.teamId, teamId),
        eq(backupRunsTable.targetId, targetId),
        eq(backupRunsTable.status, "running"),
        gt(
          backupRunsTable.startedAt,
          new Date(Date.now() - BACKUP_RUN_MAX_MS).toISOString(),
        ),
      ),
    )
    .limit(1);
  if (busy) throw userError("backups.alreadyRunning");
}

/** Again once a restore holds its lock: a backup that starts now sees the lock, one that started first shows its row. */
export async function assertNoBackupStarting(
  teamId: string,
  targetId: string,
): Promise<void> {
  await getDb().transaction((tx) => claimTarget(tx, teamId, targetId));
}

/** One holder at a time: a backup, a restore or an App Store update of the same target meet here. */
export async function claimTarget(
  tx: DbTx,
  teamId: string,
  targetId: string,
): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`backup:${targetId}`}))`,
  );
  await assertNotAlreadyBackingUp(teamId, targetId, tx);
}

export async function executeBackup(
  teamId: string,
  actor: string,
  opts: {
    backupId: string | null;
    kind: BackupTargetKind;
    databaseId: string | null;
    appId: string | null;
    destinationId: string;
    retentionCount: number;
    /** A missed pause is no failure yet: no alert, and PauseMissedError for the scheduler to try again. */
    retryMissedPause?: boolean;
    /** The second try of a run that missed its pause. */
    secondTry?: boolean;
    /** The scheduler says a skip itself: a target that should be running is an alert too. */
    scheduled?: boolean;
    /** Told the run's id once its row is saved, for a caller that does not wait for the end. */
    onStarted?: (runId: string) => void;
  },
): Promise<BackupRun> {
  const startedAt = nowIso();
  const runId = newId("brun");
  const targetKey =
    (opts.kind === "database" ? opts.databaseId : opts.appId) ?? "";
  if (targetKey) await assertNotAlreadyBackingUp(teamId, targetKey);
  // A backup taken mid-restore would keep half of each.
  const assertNotRestoring = () => {
    if (targetKey && hasPendingLock(`restore:${targetKey}`))
      throw userError("backups.restore.running", { kind: opts.kind });
  };
  assertNotRestoring();
  // Only the copy that runs is backed up: a stopped or stale one is skipped, never kept (c43: 398 B of memos).
  const said = {
    appId: opts.kind === "app" ? opts.appId : null,
    databaseId: opts.kind === "database" ? opts.databaseId : null,
  };
  const live = targetKey ? await liveCopy(teamId, opts.kind, targetKey) : null;
  if (live?.skip) {
    if (!opts.scheduled) await saySkippedOnce(teamId, said, actor, live.skip);
    throw new TargetDownError(live.skip);
  }
  const run: BackupRun = {
    id: runId,
    teamId,
    backupId: opts.backupId,
    targetKind: opts.kind,
    databaseId: opts.kind === "database" ? opts.databaseId : null,
    appId: opts.kind === "app" ? opts.appId : null,
    destinationId: opts.destinationId,
    // Denormalized: the two FK columns above are ON DELETE SET NULL, so deleting the target blanks them.
    targetId: (opts.kind === "database" ? opts.databaseId : opts.appId) ?? "",
    objectKey: "",
    sizeBytes: 0,
    decryptedSizeBytes: null,
    heldMs: null,
    sha256: null,
    orphanedAt: null,
    status: "running",
    error: null,
    startedAt,
    finishedAt: null,
  };
  let label = await targetLabel(teamId, opts.kind, opts.databaseId, opts.appId);
  const before = await getDb().transaction(async (tx) => {
    if (targetKey) {
      // Two runs that both passed the checks above meet here, and the second finds the first's row.
      await claimTarget(tx, teamId, targetKey);
      assertNotRestoring();
      if (opts.kind === "app")
        await assertNotStoreUpdating({ id: targetKey, name: label }, tx);
    }
    const install =
      opts.kind === "app" ? await loadStoreInstall(targetKey, tx) : null;
    await tx.insert(backupRunsTable).values({
      ...backupRunToRow(run),
      storeRelease: install?.release ?? null,
    });
    if (opts.backupId) {
      const [prev] = await tx
        .select({
          lastRunAt: backupsTable.lastRunAt,
          lastStatus: backupsTable.lastStatus,
        })
        .from(backupsTable)
        .where(eq(backupsTable.id, opts.backupId));
      await tx
        .update(backupsTable)
        .set({ lastRunAt: startedAt, lastStatus: "running" })
        .where(eq(backupsTable.id, opts.backupId));
      return prev;
    }
  });
  publishTeamChanged(teamId, "backup");
  opts.onStarted?.(runId);

  let activityAppId: string | null = opts.kind === "app" ? opts.appId : null;
  let activityDatabaseId: string | null =
    opts.kind === "database" ? opts.databaseId : null;
  let targetServerId = "";
  let result: BackupOutcome | null = null;
  let failure: string | null = null;
  // How long the App was paused, kept on a failed run too (c46: the 1 s pause's own failure had none).
  let heldMs: number | null = null;
  let unchecked = false;
  // A live copy whose data holds no file yet is no backup and no failure: nothing is kept or alerted.
  let nothingYet = false;
  let objectKey = "";
  const abort = new AbortController();
  backupRunsInFlight.set(runId, abort);
  let creds: Awaited<
    ReturnType<typeof getDestinationWithSecretsForTeam>
  > | null = null;
  let target: ResolvedTarget | null = null;
  try {
    creds = await getDestinationWithSecretsForTeam(teamId, opts.destinationId);
    target = await resolveTarget(
      teamId,
      opts.kind,
      opts.databaseId,
      opts.appId,
    );
    label = target.label;
    activityAppId = target.appId;
    activityDatabaseId = target.databaseId;
    targetServerId = target.serverId;
    objectKey = buildObjectKey({
      teamId,
      kind: opts.kind,
      targetId: target.targetId,
      runId,
      ext: artifactExt(
        opts.kind,
        target.dbType,
        Boolean(creds.destination.ageRecipient),
      ),
      at: new Date(startedAt),
    });
    await getDb()
      .update(backupRunsTable)
      .set({ objectKey })
      .where(eq(backupRunsTable.id, runId));

    const transport = {
      serverId: target.serverId,
      kind: opts.kind,
      database: target.database,
      project: target.project,
    };
    failure = await roomForBackup(creds, transport, target.targetId);
    if (!failure) {
      result = await backupToDestination(
        creds,
        transport,
        objectKey,
        abort.signal,
      );
      heldMs = result.heldMs || null;
      if (!result.ok)
        failure = result.error || userError("backups.run.failed").message;
      nothingYet = !!live?.runs && result.error === AGENT_NO_VOLUME_FILE;
    }

    if (
      !failure &&
      result?.ok &&
      target.project?.volumeNames.length &&
      result.sizeBytes <= READ_BACK_MAX_BYTES &&
      !(await archiveHoldsData(
        creds,
        destinationServerId(creds.destination, target.serverId),
        result.objectKey,
        result.sha256,
      ).catch(() => {
        unchecked = true;
        return true;
      }))
    ) {
      failure = emptyArchiveMessage(label);
      nothingYet = !!live?.runs;
      await removeLanded(creds, target.serverId, result.objectKey, runId);
      result = null;
    }
  } catch (e) {
    // A server that dropped away mid-run is offline: say which, never the transport's words.
    const offline = unreachableMessage(e);
    failure =
      (await backupServerOffline(e, targetServerId).catch(() => null)) ??
      offline ??
      serverErrorText(mapBackupUnsupported(e));
  } finally {
    backupRunsInFlight.delete(runId);
  }
  if (failure && activityAppId && targetServerId)
    failure =
      (await cutByMove(activityAppId, targetServerId, label)) ?? failure;

  if (nothingYet && live) {
    const message = await nothingYetMessage(
      labeledTarget(opts.kind, label),
      live.server,
    );
    const dropped = await getDb()
      .delete(backupRunsTable)
      .where(
        and(
          eq(backupRunsTable.id, runId),
          eq(backupRunsTable.status, "running"),
        ),
      )
      .returning({ id: backupRunsTable.id });
    if (dropped.length === 0) throw userError("backups.canceled");
    if (opts.backupId && before)
      await getDb()
        .update(backupsTable)
        .set(before)
        .where(eq(backupsTable.id, opts.backupId));
    await saySkippedOnce(teamId, said, actor, message);
    throw new Error(
      translateActivity(currentLocale(), message.key, message.params),
    );
  }

  const finishedAt = nowIso();
  let canceled = false;
  // A backup that lands after its App or database was deleted is removed, never kept as a backup (ADR-0043).
  const gone = !failure && (await targetGone(opts));
  if (gone) {
    failure = userError("backups.run.deletedWhileRunning").message;
    if (result?.ok && result.objectKey && creds)
      await removeLanded(creds, targetServerId, result.objectKey, runId);
    result = null;
  }
  const finished = await getDb().transaction(async (tx): Promise<BackupRun> => {
    const set = failure
      ? { status: "failed" as const, error: failure, heldMs, finishedAt }
      : {
          status: "success" as const,
          error: null,
          objectKey: result!.objectKey,
          sizeBytes: result!.sizeBytes,
          decryptedSizeBytes: result!.decryptedSizeBytes || null,
          heldMs,
          sha256: result!.sha256 || null,
          finishedAt,
        };
    const updated = await tx
      .update(backupRunsTable)
      .set(set)
      .where(
        and(
          eq(backupRunsTable.id, runId),
          // running is part of the WHERE: a cancel that landed meanwhile must not be flipped back to success.
          eq(backupRunsTable.status, "running"),
        ),
      )
      .returning();
    if (updated.length === 0) {
      const still = await tx
        .select({ status: backupRunsTable.status })
        .from(backupRunsTable)
        .where(eq(backupRunsTable.id, runId))
        .limit(1);
      // No row left: its target was deleted meanwhile, with its backups.
      canceled = !still[0] || still[0].status === "canceled";
      return { ...run, ...set } as BackupRun;
    }
    if (opts.backupId) {
      await tx
        .update(backupsTable)
        .set({
          lastRunAt: finishedAt,
          lastStatus: failure ? "failed" : "success",
        })
        .where(eq(backupsTable.id, opts.backupId));
    }
    return assembleBackupRun(updated[0]!);
  });

  // A cancel can cut off the answer of a copy that already landed: its key goes either way.
  if (canceled) {
    const landed = result?.objectKey || objectKey;
    if (landed && creds)
      await removeLanded(creds, targetServerId, landed, runId);
    throw userError("backups.canceled");
  }
  if (gone) throw userError("backups.targetDeleted", { label });

  const retry = !!opts.retryMissedPause && missedPause(failure);
  const what = labeledTarget(opts.kind, label);
  await recordActivity(
    "backup",
    retry
      ? activityText("backups.retried", { ...what, error: failure! })
      : failure
        ? activityText("backups.failed", {
            ...what,
            again: opts.secondTry && missedPause(failure) ? "yes" : "no",
            error: failure,
          })
        : activityText("backups.done", {
            ...what,
            size: formatBytes(finished.sizeBytes),
            unchecked: unchecked ? "yes" : "no",
            held: heldText(result?.heldMs),
            why: result?.heldWhy || "none",
          }),
    actor,
    activityAppId,
    teamId,
    null,
    activityDatabaseId,
  );
  if (retry) throw new PauseMissedError(failure!);
  dispatchAlert({
    teamId,
    key: failure ? "backup_failed" : "backup_succeeded",
    ...localized((t) =>
      failure
        ? { title: t("backups.failed", { label }), body: failure }
        : {
            title: t("backups.done.title", { label }),
            body: t("backups.done.body", {
              size: formatBytes(finished.sizeBytes),
            }),
          },
    ),
    path: "/storage",
    appId: activityAppId,
  });

  if (failure) throw new Error(failure);
  // Once this run counts: pruned while it still ran, one backup too many was always kept.
  await pruneRetention(
    teamId,
    target!,
    opts.destinationId,
    opts.backupId,
    opts.backupId ? opts.retentionCount : MAX_RUNS_PER_TARGET,
  ).catch((e) =>
    console.warn(
      `[backups] retention prune failed for ${label}: ${e instanceof Error ? e.message : String(e)}`,
    ),
  );
  return finished;
}

// c49: a backup cut by a move said the agent's words ("no such volume").
async function cutByMove(
  appId: string,
  ranOn: string,
  label: string,
): Promise<string | null> {
  const [app] = await getDb()
    .select({ serverId: appsTable.serverId, server: serversTable.name })
    .from(appsTable)
    .leftJoin(serversTable, eq(serversTable.id, appsTable.serverId))
    .where(eq(appsTable.id, appId));
  if (!app?.serverId || app.serverId === ranOn) return null;
  return userError("backups.run.movedAway", {
    label,
    server: app.server ?? "another server",
  }).message;
}

async function removeLanded(
  creds: NonNullable<
    Awaited<ReturnType<typeof getDestinationWithSecretsForTeam>>
  >,
  targetServerId: string,
  objectKey: string,
  runId: string,
): Promise<void> {
  try {
    const via =
      destinationServerId(creds.destination, targetServerId) ||
      (await anyBackupCapableServer(creds.destination.teamId));
    if (via) await deleteFromDestination(creds, via, objectKey);
  } catch (e) {
    console.warn(
      `[backups] run ${runId} left ${objectKey} behind: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}

/** Its App or database is gone, or on its way out. */
async function targetGone(opts: {
  kind: BackupTargetKind;
  appId: string | null;
  databaseId: string | null;
}): Promise<boolean> {
  const db = getDb();
  if (opts.kind === "app" && opts.appId) {
    const [a] = await db
      .select({ deletingAt: appsTable.deletingAt })
      .from(appsTable)
      .where(eq(appsTable.id, opts.appId))
      .limit(1);
    return !a || !!a.deletingAt;
  }
  if (opts.kind === "database" && opts.databaseId) {
    const [d] = await db
      .select({ id: databasesTable.id })
      .from(databasesTable)
      .where(eq(databasesTable.id, opts.databaseId))
      .limit(1);
    return !d;
  }
  return false;
}

/** A delete stops its target's running backups first: what one already wrote goes (ADR-0043). */
export async function cancelBackupsOfDeleted(targetId: string): Promise<void> {
  const running = await getDb()
    .update(backupRunsTable)
    .set({
      status: "canceled",
      error: userError("backups.run.targetDeleted").message,
      finishedAt: nowIso(),
    })
    .where(
      and(
        eq(backupRunsTable.targetId, targetId),
        eq(backupRunsTable.status, "running"),
      ),
    )
    .returning({ id: backupRunsTable.id });
  for (const r of running) backupRunsInFlight.get(r.id)?.abort();
}

export async function cancelBackupRun(runId: string): Promise<boolean> {
  const { membership } = await requireMembership();
  const teamId = membership.teamId;
  const actor = await actorName();

  const row = await teamBackupRun(runId, teamId);
  if (!row) throw userError("backups.notFound");
  const run = assembleBackupRun(row);
  await requireBackupCapability(run, "manage_backups");

  const stopped = await getDb()
    .update(backupRunsTable)
    .set({
      status: "canceled",
      error: userError("backups.run.canceledBy", { actor }).message,
      finishedAt: nowIso(),
    })
    .where(
      // Compare-and-swap first, abort second: a dump that finished a second ago keeps its real artifact.
      and(eq(backupRunsTable.id, runId), eq(backupRunsTable.status, "running")),
    )
    .returning({ id: backupRunsTable.id });
  if (stopped.length === 0) return false;

  if (run.backupId)
    await getDb()
      .update(backupsTable)
      .set({ lastStatus: "canceled" })
      .where(
        and(eq(backupsTable.id, run.backupId), eq(backupsTable.teamId, teamId)),
      );

  backupRunsInFlight.get(runId)?.abort();

  const target = await downloadTargetFor(run, teamId);
  await recordActivity(
    "backup",
    activityText("backups.canceled", {
      ...namedTarget(run.targetKind, target.label),
    }),
    actor,
    run.appId,
    teamId,
    null,
    run.databaseId,
  );
  return true;
}
