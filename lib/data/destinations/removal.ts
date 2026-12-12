import "server-only";

import { and, count, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import {
  backups as backupsTable,
  backupRuns as backupRunsTable,
  backupDestination as destTable,
} from "../../db/schema/control-plane/backups";
import { getCurrentUser } from "../../auth/current-user";
import {
  requireActiveTeamId,
  requireCapability,
  requireTeamWide,
} from "../../membership";
import { recordActivity } from "../activity";
import { notCopied } from "../backups/copied-runs";
import { anyBackupCapableServer } from "../backups/target-lookup";
import {
  destinationServerId,
  getDestinationWithSecretsForTeam,
} from "./credentials";
import { loadDestination } from "./listing";
import { userError } from "../../i18n/user-error";

export interface DestinationRemovalImpact {
  schedules: number;
  runs: number;
  artifacts: number;
}

export async function destinationRemovalImpact(
  id: string,
): Promise<DestinationRemovalImpact> {
  const teamId = await requireActiveTeamId();
  await requireTeamWide("backup destinations");
  return removalImpactIn(teamId, id);
}

/** Ungated: the caller holds the gate. */
export async function removalImpactIn(
  teamId: string,
  id: string,
): Promise<DestinationRemovalImpact> {
  const [sched] = await getDb()
    .select({ n: count() })
    .from(backupsTable)
    .where(
      and(eq(backupsTable.destinationId, id), eq(backupsTable.teamId, teamId)),
    );
  const [runs] = await getDb()
    .select({ n: count() })
    .from(backupRunsTable)
    .where(
      and(
        eq(backupRunsTable.destinationId, id),
        eq(backupRunsTable.teamId, teamId),
      ),
    );
  const [stored] = await getDb()
    .select({ n: count() })
    .from(backupRunsTable)
    .where(
      and(
        eq(backupRunsTable.destinationId, id),
        eq(backupRunsTable.teamId, teamId),
        eq(backupRunsTable.status, "success"),
        notCopied,
      ),
    );
  return {
    schedules: Number(sched?.n ?? 0),
    runs: Number(runs?.n ?? 0),
    artifacts: Number(stored?.n ?? 0),
  };
}

export async function deleteDestination(
  id: string,
  opts: { deleteArtifacts?: boolean } = {},
): Promise<void> {
  const { membership } = await requireCapability("manage_backup_destinations");
  if (opts.deleteArtifacts) await requireCapability("delete_backups");
  else await refuseLosingTheKey(membership.teamId, id);
  const user = (await getCurrentUser())!;
  await dropDestination(membership.teamId, id, user.name, opts);
}

// Removing the destination deletes the only key that opens the encrypted files it keeps.
async function refuseLosingTheKey(teamId: string, id: string): Promise<void> {
  const d = await loadDestination(id, teamId);
  if (!d?.ageRecipient || d.recoveryKeySavedAt) return;
  const { artifacts } = await removalImpactIn(teamId, id);
  if (artifacts === 0) return;
  throw userError("backups.destination.encryptedFiles", {
    count: artifacts,
    name: d.name,
  });
}

/** Ungated: `deleteDestination` holds the gate, or an instance admin removing the server it lives on. */
export async function dropDestination(
  teamId: string,
  id: string,
  actorName: string,
  opts: { deleteArtifacts?: boolean } = {},
): Promise<void> {
  const d = await loadDestination(id, teamId);
  if (!d) throw userError("notFound");

  if (opts.deleteArtifacts) {
    const runs = await getDb()
      .select({ objectKey: backupRunsTable.objectKey })
      .from(backupRunsTable)
      .where(
        and(
          eq(backupRunsTable.destinationId, id),
          eq(backupRunsTable.teamId, teamId),
          eq(backupRunsTable.status, "success"),
          notCopied,
        ),
      );
    const keys = runs
      .filter((r) => r.objectKey)
      .map((r) => ({ key: r.objectKey }));
    if (keys.length > 0) {
      const { deleteManyFromDestination } = await import("../backup-transport");
      const creds = await getDestinationWithSecretsForTeam(teamId, id);
      const via =
        destinationServerId(creds.destination, "") ||
        (await anyBackupCapableServer(teamId));
      if (!via) throw userError("backups.destination.noServerReaches");
      const results = await deleteManyFromDestination(creds, via, keys);
      const failed = results.filter((r) => !r.ok);
      if (failed.length > 0)
        throw failed[0]!.error
          ? new Error(failed[0]!.error)
          : userError("backups.destination.filesNotDeleted", {
              count: failed.length,
            });
    }
  }
  await getDb().transaction(async (tx) => {
    await tx
      .delete(backupRunsTable)
      .where(
        and(
          eq(backupRunsTable.destinationId, id),
          eq(backupRunsTable.teamId, teamId),
        ),
      );
    await tx
      .delete(backupsTable)
      .where(
        and(
          eq(backupsTable.destinationId, id),
          eq(backupsTable.teamId, teamId),
        ),
      );
    await tx
      .delete(destTable)
      .where(and(eq(destTable.id, id), eq(destTable.teamId, teamId)));
  });
  await recordActivity(
    "s3",
    opts.deleteArtifacts
      ? `Removed backup destination ${d.name} and the backups kept there`
      : `Removed backup destination ${d.name}`,
    actorName,
    null,
    teamId,
  );
}
