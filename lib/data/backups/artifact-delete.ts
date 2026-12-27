import "server-only";

import { and, count, eq, inArray, ne, type SQL } from "drizzle-orm";

import { getDb } from "../../db/client";
import {
  backupDestination as backupDestinationTable,
  backupRuns as backupRunsTable,
} from "../../db/schema/control-plane/backups";
import { targetPrefix } from "../backup-objectkey";
import type { BackupLeftover } from "../team-delete";
import { assembleBackupRun } from "../backup-rows";
import { actorName } from "../../auth/current-user";
import {
  requireActiveTeamId,
  requireCapability,
  requireMembership,
} from "../../membership";
import { recordActivity } from "../activity";
import { requireAppCapability } from "../node-access";
import { loadTeamApp } from "../app-graph-load";
import {
  destinationServerId,
  getDestinationWithSecretsForTeam,
} from "../destinations/credentials";
import {
  deleteFromDestination,
  deleteManyFromDestination,
} from "../backup-transport";
import {
  anyBackupCapableServer,
  databaseServerId,
  downloadTargetFor,
  runTargetWhere,
} from "./target-lookup";
import { backupTargetInScope, requireBackupCapability } from "./target-access";
import { notCopied, ownsArtifact } from "./copied-runs";
import { formatBytes } from "./format-bytes";
import { cancelBackupsOfDeleted } from "./execute-backup";
import type { BackupTargetKind } from "../../types/backup";
import { userError } from "../../i18n/user-error";
import { activityText, namedTarget } from "../../i18n/activity-text";

export async function deleteBackupRun(runId: string): Promise<void> {
  const { membership } = await requireMembership();
  const teamId = membership.teamId;
  const actor = await actorName();

  const runRows = await getDb()
    .select()
    .from(backupRunsTable)
    .where(
      and(eq(backupRunsTable.id, runId), eq(backupRunsTable.teamId, teamId)),
    )
    .limit(1);
  if (!runRows[0]) throw userError("backups.notFound");
  const run = assembleBackupRun(runRows[0]);
  await requireBackupCapability(run, "delete_backups");
  if (run.status === "running") throw userError("backups.stillRunning");

  const target = await downloadTargetFor(run, teamId);
  if (ownsArtifact({ ...run, copiedFrom: runRows[0].copiedFrom })) {
    const creds = await getDestinationWithSecretsForTeam(
      teamId,
      run.destinationId,
    );
    const via =
      destinationServerId(creds.destination, target.serverId ?? "") ||
      (await anyBackupCapableServer(teamId));
    if (!via) throw userError("backups.noServerReaches");
    // Artifact first, record second, or the object outlives everything that could name it.
    const res = await deleteFromDestination(creds, via, run.objectKey);
    // The agent resolves ok:false for a destination-side refusal rather than throwing.
    if (!res.ok)
      throw res.error
        ? new Error(res.error)
        : userError("backups.fileNotDeleted");
  }

  await getDb()
    .delete(backupRunsTable)
    .where(
      and(eq(backupRunsTable.id, runId), eq(backupRunsTable.teamId, teamId)),
    );

  await recordActivity(
    "backup",
    activityText("backups.runDeleted", {
      ...namedTarget(run.targetKind, target.label),
      size: run.sizeBytes ? formatBytes(run.sizeBytes) : "none",
    }),
    actor,
    run.appId,
    teamId,
    null,
    run.databaseId,
  );
}

async function deleteDestinationArtifacts(
  teamId: string,
  input: {
    kind: BackupTargetKind;
    targetId: string;
    destinationId: string;
    serverId: string;
  },
): Promise<number> {
  const creds = await getDestinationWithSecretsForTeam(
    teamId,
    input.destinationId,
  );

  const runs = await getDb()
    .select({
      id: backupRunsTable.id,
      objectKey: backupRunsTable.objectKey,
      status: backupRunsTable.status,
      copiedFrom: backupRunsTable.copiedFrom,
    })
    .from(backupRunsTable)
    .where(
      and(
        eq(backupRunsTable.teamId, teamId),
        eq(backupRunsTable.destinationId, input.destinationId),
        runTargetWhere(input.kind, input.targetId),
      ),
    );
  const withArtifacts = runs.filter(ownsArtifact);

  // By exact key, never by prefix: two server destinations on one host share the same managed folder.
  const results = await deleteManyFromDestination(
    creds,
    input.serverId,
    withArtifacts.map((r) => ({ key: r.objectKey })),
  );
  const failed = results.filter((r) => !r.ok);
  const kept = new Set(
    withArtifacts.filter((_, i) => !results[i]?.ok).map((r) => r.id),
  );
  const deleted = results.reduce((n, r) => n + r.deleted, 0);

  // A running run owns no artifact yet, so dropping its row would orphan the dump it is about to land.
  const removable = runs
    .filter((r) => r.status !== "running" && !kept.has(r.id))
    .map((r) => r.id);
  if (removable.length > 0)
    await getDb()
      .delete(backupRunsTable)
      .where(inArray(backupRunsTable.id, removable));
  if (failed.length > 0)
    throw failed[0]!.error
      ? new Error(failed[0]!.error)
      : userError("backups.artifactsNotDeleted", { count: failed.length });
  return deleted;
}

export async function countBackupArtifacts(input: {
  kind: BackupTargetKind;
  targetId: string;
}): Promise<number> {
  const teamId = await requireActiveTeamId();
  if (!(await backupTargetInScope(input.kind, input.targetId))) return 0;
  const [row] = await getDb()
    .select({ n: count() })
    .from(backupRunsTable)
    .where(
      and(
        eq(backupRunsTable.teamId, teamId),
        eq(backupRunsTable.status, "success"),
        runTargetWhere(input.kind, input.targetId),
      ),
    );
  return Number(row?.n ?? 0);
}

// The files `ownsArtifact` names, as a query.
const ownArtifact = and(
  eq(backupRunsTable.status, "success"),
  ne(backupRunsTable.objectKey, ""),
  notCopied,
);

async function destinationsOf(
  teamId: string,
  input: { kind: BackupTargetKind; targetId: string },
  runs?: SQL,
): Promise<string[]> {
  const rows = await getDb()
    .selectDistinct({ destinationId: backupRunsTable.destinationId })
    .from(backupRunsTable)
    .where(
      and(
        eq(backupRunsTable.teamId, teamId),
        runTargetWhere(input.kind, input.targetId),
        runs,
      ),
    );
  return rows.map((r) => r.destinationId);
}

// Wiping a LIVE target's backups is deleting backups, one or all.
export async function deleteAllBackupArtifacts(input: {
  kind: BackupTargetKind;
  targetId: string;
}): Promise<{ deleted: number; failedDestinations: BackupLeftover[] }> {
  await requireBackupCapability(
    {
      targetKind: input.kind,
      appId: input.kind === "app" ? input.targetId : null,
    },
    "delete_backups",
  );
  // The capability alone cannot see a project clamp, so a narrowed token is refused by this scope check.
  if (!(await backupTargetInScope(input.kind, input.targetId)))
    throw userError("notFound");
  return sweepTargetBackups(await requireActiveTeamId(), input);
}

// Only for a target being deleted: its backups go with it, under the target's own delete capability.
export async function deleteBackupsWithTarget(input: {
  kind: BackupTargetKind;
  targetId: string;
}): Promise<void> {
  const { teamId } =
    input.kind === "app"
      ? await requireAppCapability(input.targetId, "delete_apps")
      : await requireCapability("delete_databases");
  await removeTargetBackups(teamId, input);
}

/**
 * Ungated: the caller holds the target's delete gate, or is a closure the staff scheduled.
 * `leaveLeftovers`: past the point of no return, what cannot be deleted is handed back instead of refused.
 */
export async function removeTargetBackups(
  teamId: string,
  input: { kind: BackupTargetKind; targetId: string },
  opts: { leaveLeftovers?: boolean } = {},
): Promise<BackupLeftover[]> {
  const refuse = (count: number) =>
    userError("backups.targetNotDeleted", { count, kind: input.kind });
  if (!opts.leaveLeftovers) {
    const refusing = await destinationsRefusing(teamId, input);
    if (refusing > 0) throw refuse(refusing);
  }
  await cancelBackupsOfDeleted(input.targetId);
  const failed = (await sweepTargetBackups(teamId, input)).failedDestinations;
  if (failed.length > 0 && !opts.leaveLeftovers) throw refuse(failed.length);
  return failed;
}

/** How many of several destinations would refuse, asked before any loses a file: each deletes one it never had. */
async function destinationsRefusing(
  teamId: string,
  input: { kind: BackupTargetKind; targetId: string },
): Promise<number> {
  const holding = await destinationsOf(teamId, input, ownArtifact);
  if (holding.length < 2) return 0;
  const serverId = await serverReaching(teamId, input);
  const key = `${targetPrefix(teamId, input.kind, input.targetId)}.delete-check`;
  const refused = await Promise.all(
    holding.map(async (id) => {
      try {
        const creds = await getDestinationWithSecretsForTeam(teamId, id);
        return !(await deleteFromDestination(creds, serverId, key)).ok;
      } catch {
        return true;
      }
    }),
  );
  return refused.filter(Boolean).length;
}

// A target with no server still has files: a server destination is reached by its own server, a bucket by any.
async function serverReaching(
  teamId: string,
  input: { kind: BackupTargetKind; targetId: string },
): Promise<string> {
  return (
    (input.kind === "database"
      ? await databaseServerId(input.targetId, teamId)
      : (await loadTeamApp(input.targetId, teamId))?.serverId) ??
    (await anyBackupCapableServer(teamId)) ??
    ""
  );
}

async function sweepTargetBackups(
  teamId: string,
  input: { kind: BackupTargetKind; targetId: string },
): Promise<{ deleted: number; failedDestinations: BackupLeftover[] }> {
  const destinations = await destinationsOf(teamId, input);
  if (destinations.length === 0) return { deleted: 0, failedDestinations: [] };
  const serverId = await serverReaching(teamId, input);

  let deleted = 0;
  const failedDestinations: BackupLeftover[] = [];
  for (const destinationId of destinations) {
    try {
      deleted += await deleteDestinationArtifacts(teamId, {
        kind: input.kind,
        targetId: input.targetId,
        destinationId,
        serverId,
      });
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      console.warn(
        `[backups] failed to delete artifacts for ${input.kind} ${input.targetId} ` +
          `in destination ${destinationId}: ${error}`,
      );
      const [d] = await getDb()
        .select({ name: backupDestinationTable.name })
        .from(backupDestinationTable)
        .where(eq(backupDestinationTable.id, destinationId));
      failedDestinations.push({
        destination: d?.name ?? destinationId,
        prefix: targetPrefix(teamId, input.kind, input.targetId),
        viaServerId: serverId,
        error,
      });
    }
  }
  return { deleted, failedDestinations };
}
