import "server-only";

// Group 4 of the writes: databases, their console, backup schedules and backups.
import { deleteBackupRun } from "../../data/backups/artifact-delete";
import {
  createBackup,
  deleteBackup,
  toggleBackup,
  updateBackup,
} from "../../data/backups/schedules";
import { execInDatabase } from "../../data/database-console";
import { moveDatabaseToEnvironment } from "../../data/databases/environment-move";
import {
  deleteDatabase,
  restartDatabase,
  setDatabaseRunning,
} from "../../data/databases/lifecycle";
import { createDatabase } from "../../data/databases/provision";
import {
  getDatabase,
  requireDatabase,
  type DatabaseDTO,
} from "../../data/databases/rows";
import {
  renameDatabase,
  updateDatabaseImage,
  updateDatabaseResources,
} from "../../data/databases/settings";
import { requireCapability } from "../../membership";
import type { WriteRunners } from "./executor-app";
import { notFound, v1Backup, v1DatabaseStatus, type V1Database } from "./v1";

export const v1Database = (d: DatabaseDTO): V1Database => ({
  id: d.id,
  teamId: d.teamId,
  name: d.name,
  engine: d.type,
  version: d.version,
  status: v1DatabaseStatus(d.status),
  environmentId: d.environmentId,
  createdAt: d.createdAt,
});

// A long action answers once Deplo has the database in hand; the rest runs behind, as apps.start does.
async function inBackground(
  databaseId: string,
  action: string,
  run: () => Promise<void>,
): Promise<{ accepted: true }> {
  const { teamId } = await requireCapability("control_databases");
  await requireDatabase(databaseId, teamId);
  void run().catch((e) =>
    console.error(`[extensions] ${action} of ${databaseId} failed:`, e),
  );
  return { accepted: true };
}

// Each input is the MCP tool's; the lib/data calls its GraphQL mutations make, in the same order.
export const DATABASE_WRITES: WriteRunners<
  | "databases.create"
  | "databases.configure"
  | "databases.start"
  | "databases.stop"
  | "databases.restart"
  | "databases.delete"
  | "databases.console"
  | "backups.schedule.write"
  | "backups.delete"
> = {
  "databases.create": async (i) =>
    v1Database(
      await createDatabase({
        name: i.name,
        type: i.type,
        version: i.version,
        serverId: i.serverId,
        environmentId: null,
        dbName: i.dbName,
        username: i.username,
      }),
    ),
  "databases.configure": async (i) => {
    const id = i.databaseId;
    if (i.name !== undefined) await renameDatabase(id, i.name);
    if (
      i.version !== undefined ||
      i.customImage !== undefined ||
      i.customCommand !== undefined
    )
      await updateDatabaseImage(id, {
        version: i.version,
        customImage: i.customImage,
        customCommand: i.customCommand,
      });
    if (i.resources) await updateDatabaseResources(id, i.resources);
    if (i.environmentId !== undefined)
      await moveDatabaseToEnvironment(id, i.environmentId);
    return null;
  },
  "databases.start": ({ databaseId }) =>
    inBackground(databaseId, "databases.start", () =>
      setDatabaseRunning(databaseId, true),
    ),
  "databases.stop": ({ databaseId }) =>
    inBackground(databaseId, "databases.stop", () =>
      setDatabaseRunning(databaseId, false),
    ),
  "databases.restart": ({ databaseId }) =>
    inBackground(databaseId, "databases.restart", () =>
      restartDatabase(databaseId),
    ),
  "databases.delete": async ({ databaseId }) => {
    await deleteDatabase(databaseId);
    return null;
  },
  // Deplo answers a missing database in the output: v1 answers it as NOT_FOUND.
  "databases.console": async ({ databaseId, command }) => {
    if (!(await getDatabase(databaseId))) throw notFound("database");
    const { output } = await execInDatabase(databaseId, command);
    return { output };
  },
  // set_backup_schedule fills a retention left out with 7.
  "backups.schedule.write": async (i) => {
    if (i.op === "create")
      return v1Backup(
        await createBackup({
          name: i.name,
          targetKind: i.appId ? "app" : "database",
          appId: i.appId ?? null,
          databaseId: i.databaseId ?? null,
          destinationId: i.destinationId,
          schedule: i.schedule,
          timezone: i.timezone ?? null,
          retentionCount: i.retentionCount ?? 7,
        }),
      );
    if (i.op === "update")
      await updateBackup(i.id, {
        name: i.name,
        destinationId: i.destinationId,
        schedule: i.schedule,
        timezone: i.timezone ?? null,
        retentionCount: i.retentionCount ?? 7,
      });
    else if (i.op === "switch") await toggleBackup(i.id, i.enabled);
    else await deleteBackup(i.id);
    return null;
  },
  "backups.delete": async ({ runId }) => {
    await deleteBackupRun(runId);
    return null;
  },
};
