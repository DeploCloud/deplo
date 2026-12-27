import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { backupRuns as backupRunsTable } from "../../db/schema/control-plane/backups";
import { assembleBackupRun } from "../backup-rows";
import { actorName } from "../../auth/current-user";
import { requireMembership } from "../../membership";
import { recordActivity } from "../activity";
import {
  destinationServerId,
  getDestinationWithSecretsForTeam,
} from "../destinations/credentials";
import { openArtifactDownload } from "../backup-transport";
import { anyBackupCapableServer, downloadTargetFor } from "./target-lookup";
import { requireBackupCapability } from "./target-access";
import type { BackupRun } from "../../types/backup";
import { userError } from "../../i18n/user-error";
import { activityText } from "../../i18n/activity-text";
import { namedTarget } from "./target-descriptor";

// The caller MUST call close() when the response ends - the agent connection stays open behind it.
export async function downloadBackupArtifact(runId: string): Promise<{
  filename: string;
  sizeBytes: number | null;
  chunks: AsyncGenerator<Buffer, void, unknown>;
  close: () => void;
}> {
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
  if (!runRows[0]) throw userError("backups.runNotFound");
  const run = assembleBackupRun(runRows[0]);
  if (run.status !== "success") throw userError("backups.notDownloadable");
  await requireBackupCapability(run, "restore_backups");
  // An app archive carries the app's variables decrypted, so handing the bytes over is a reveal -
  // also once the app is deleted (appId NULL), where only a team-wide grant can answer.
  if (run.targetKind === "app")
    await requireBackupCapability(run, "reveal_secrets");

  const creds = await getDestinationWithSecretsForTeam(
    teamId,
    run.destinationId,
  );
  const target = await downloadTargetFor(run, teamId);
  const label = target.label;

  const via =
    destinationServerId(creds.destination, target.serverId ?? "") ||
    (await anyBackupCapableServer(teamId));
  if (!via) throw userError("backups.noServerReaches");
  const opened = await openArtifactDownload(
    creds,
    via,
    run.objectKey,
    run.sha256 ?? "",
  );

  await recordActivity(
    "backup",
    activityText("backups.downloaded", {
      ...namedTarget(run.targetKind, label),
    }),
    actor,
    run.appId,
    teamId,
    null,
    run.databaseId,
  );
  return {
    filename: downloadFilename(label, run),
    sizeBytes: run.decryptedSizeBytes,
    ...opened,
  };
}

function downloadFilename(label: string, run: BackupRun): string {
  const slug =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "backup";
  const stamp = run.startedAt.replace(/[:.]/g, "-").replace(/-\d{3}Z$/, "Z");
  const ext = run.objectKey
    .replace(/^.*?\.(?=[a-z])/, "")
    .replace(/\.age$/, "");
  return `${slug}-${stamp}.${ext || "gz"}`;
}
