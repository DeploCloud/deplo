import { builder } from "../builder";
import { pageArgs } from "../paging";
import {
  countBackupArtifacts,
  deleteBackupRun,
  deleteAllBackupArtifacts,
} from "@/lib/data/backups/artifact-delete";
import { cancelBackupRun } from "@/lib/data/backups/execute-backup";
import { restoreBackup } from "@/lib/data/backups/restore";
import { listBackupRuns } from "@/lib/data/backups/run-listing";
import {
  runBackup,
  runAppBackup,
  runDatabaseBackup,
} from "@/lib/data/backups/run-now";
import {
  listBackups,
  createBackup,
  toggleBackup,
  updateBackup,
  deleteBackup,
  type BackupDTO,
} from "@/lib/data/backups/schedules";
import type { BackupRun } from "@/lib/types/backup";

const BackupStatusEnum = builder.enumType("BackupStatus", {
  values: ["success", "failed", "running", "canceled", "never"] as const,
});

const BackupTargetKindEnum = builder.enumType("BackupTargetKind", {
  values: ["database", "app"] as const,
});

const BackupRunStatusEnum = builder.enumType("BackupRunStatus", {
  values: ["running", "success", "failed", "canceled"] as const,
});

export const BackupRef = builder
  .objectRef<BackupDTO>("BackupSchedule")
  .implement({
    description:
      "A scheduled backup of a database or project to a backup destination.",
    fields: (t) => ({
      id: t.exposeID("id", { nullable: false }),
      teamId: t.exposeID("teamId"),
      name: t.exposeString("name"),
      targetKind: t.field({
        type: BackupTargetKindEnum,
        resolve: (b) => b.targetKind,
      }),
      databaseId: t.exposeID("databaseId", { nullable: true }),
      databaseName: t.exposeString("databaseName", { nullable: true }),
      appId: t.exposeID("appId", { nullable: true }),
      serviceName: t.exposeString("serviceName", { nullable: true }),
      destinationId: t.exposeID("destinationId"),
      destinationName: t.exposeString("destinationName"),
      schedule: t.exposeString("schedule", { description: "Cron expression." }),
      timezone: t.exposeString("timezone", {
        description: "IANA zone the cron is read in. UTC for older schedules.",
      }),
      retentionCount: t.exposeInt("retentionCount", {
        description:
          "How many backups this schedule keeps at its destination. A count, " +
          "not a window in days.",
      }),
      lastRunAt: t.exposeString("lastRunAt", { nullable: true }),
      lastStatus: t.field({
        type: BackupStatusEnum,
        resolve: (b) => b.lastStatus,
      }),
      enabled: t.exposeBoolean("enabled"),
      createdAt: t.exposeString("createdAt"),
    }),
  });

export const BackupRunRef = builder
  .objectRef<BackupRun>("BackupRun")
  .implement({
    description:
      "One executed backup - a single dump+upload artifact, and the source " +
      "for an in-place restore.",
    fields: (t) => ({
      id: t.exposeID("id", { nullable: false }),
      teamId: t.exposeID("teamId"),
      scheduleId: t.id({
        resolve: (r) => r.backupId,
        nullable: true,
        description: "The owning schedule, or null for an ad-hoc run.",
      }),
      targetKind: t.field({
        type: BackupTargetKindEnum,
        resolve: (r) => r.targetKind,
      }),
      databaseId: t.exposeID("databaseId", { nullable: true }),
      appId: t.exposeID("appId", { nullable: true }),
      destinationId: t.exposeID("destinationId"),
      objectKey: t.exposeString("objectKey", {
        description: "Object key of the stored artifact.",
      }),
      verified: t.boolean({
        description:
          "Whether Deplo recorded a checksum when it wrote this artifact, and " +
          "can therefore prove on restore that the file has not been replaced. " +
          "False for runs taken before integrity checking shipped.",
        resolve: (r) => Boolean(r.sha256),
      }),
      sizeBytes: t.exposeFloat("sizeBytes"),
      heldMs: t.exposeFloat("heldMs", {
        nullable: true,
        description:
          "How long the App was paused so its data could be copied consistently, in milliseconds. Null when it was not paused.",
      }),
      status: t.field({
        type: BackupRunStatusEnum,
        resolve: (r) => r.status,
      }),
      error: t.exposeString("error", { nullable: true }),
      startedAt: t.exposeString("startedAt"),
      finishedAt: t.exposeString("finishedAt", { nullable: true }),
    }),
  });

const CreateBackupInputType = builder.inputType("CreateBackupScheduleInput", {
  fields: (t) => ({
    name: t.string({ required: true }),
    targetKind: t.field({ type: BackupTargetKindEnum, required: false }),
    databaseId: t.id({ required: false }),
    appId: t.id({ required: false }),
    destinationId: t.id({ required: true }),
    schedule: t.string({ required: true }),
    timezone: t.string({ required: false }),
    retentionCount: t.int({ required: true }),
  }),
});

const UpdateBackupInputType = builder.inputType("UpdateBackupScheduleInput", {
  fields: (t) => ({
    name: t.string({ required: true }),
    destinationId: t.id({ required: true }),
    schedule: t.string({ required: true }),
    timezone: t.string({ required: false }),
    retentionCount: t.int({ required: true }),
  }),
});

builder.queryFields((t) => ({
  backupSchedules: t.field({
    type: [BackupRef],
    authScopes: { loggedIn: true },
    description: "All backup schedules in the active team, newest first.",
    resolve: () => listBackups(),
  }),
  backupRuns: t.field({
    type: [BackupRunRef],
    authScopes: { loggedIn: true },
    description:
      "Recorded backup runs for one target (an app OR a database), " +
      "newest first. Pass exactly one of appId / databaseId. Without `limit`, every run.",
    args: {
      appId: t.arg.id({ required: false }),
      databaseId: t.arg.id({ required: false }),
      ...pageArgs,
    },
    resolve: (_r, { appId, databaseId, limit, offset }) =>
      listBackupRuns({
        appId: appId ?? undefined,
        databaseId: databaseId ?? undefined,
        limit: limit ?? undefined,
        offset: offset ?? undefined,
      }),
  }),
  backupArtifactCount: t.int({
    authScopes: { loggedIn: true },
    description:
      "How many stored backup artifacts (successful runs) one target has. " +
      "Deleting the target removes them, so this is what that delete takes " +
      "with it.",
    args: {
      targetKind: t.arg({ type: BackupTargetKindEnum, required: true }),
      targetId: t.arg.id({ required: true }),
    },
    resolve: (_r, { targetKind, targetId }) =>
      countBackupArtifacts({ kind: targetKind, targetId }),
  }),
}));

builder.mutationFields((t) => ({
  createBackupSchedule: t.field({
    type: "Boolean",
    authScopes: { capability: "manage_backups" },
    unauthorizedError: () =>
      "You can’t schedule a backup with your role in this team. Ask a team admin for the Manage backups permission.",
    description: "Create a backup schedule. Returns true.",
    args: { input: t.arg({ type: CreateBackupInputType, required: true }) },
    resolve: async (_r, { input }) => {
      await createBackup({
        name: input.name,
        targetKind: input.targetKind ?? undefined,
        databaseId: input.databaseId ?? null,
        appId: input.appId ?? null,
        destinationId: input.destinationId,
        schedule: input.schedule,
        timezone: input.timezone ?? null,
        retentionCount: input.retentionCount,
      });
      return true;
    },
  }),
  runBackupSchedule: t.field({
    type: "Boolean",
    authScopes: { capability: "manage_backups" },
    unauthorizedError: () =>
      "You can’t run this backup with your role in this team. Ask a team admin for the Manage backups permission.",
    description: "Run a backup schedule manually now. Returns true.",
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_r, { id }) => {
      await runBackup(id);
      return true;
    },
  }),
  runAppBackup: t.field({
    type: "Boolean",
    authScopes: { capability: "manage_backups" },
    unauthorizedError: () =>
      "You can’t back up this App with your role in this team. Ask a team admin for the Manage backups permission.",
    description:
      "Run an ad-hoc backup of an app now (no owning schedule). Returns " +
      "true.",
    args: {
      id: t.arg.id({ required: true }),
      destinationId: t.arg.id({ required: true }),
    },
    resolve: async (_r, { id: appId, destinationId }) => {
      await runAppBackup(appId, destinationId);
      return true;
    },
  }),
  runDatabaseBackup: t.field({
    type: "Boolean",
    authScopes: { capability: "manage_backups" },
    unauthorizedError: () =>
      "You can’t back up this database with your role in this team. Ask a team admin for the Manage backups permission.",
    description:
      "Run an ad-hoc backup of a database now (no owning schedule). Returns " +
      "true.",
    args: {
      databaseId: t.arg.id({ required: true }),
      destinationId: t.arg.id({ required: true }),
    },
    resolve: async (_r, { databaseId, destinationId }) => {
      await runDatabaseBackup(databaseId, destinationId);
      return true;
    },
  }),
  restoreBackup: t.field({
    type: "Boolean",
    authScopes: { capability: "restore_backups" },
    unauthorizedError: () =>
      "You can’t restore this backup with your role in this team. Ask a team admin for the Restore backups permission.",
    description:
      "Restore a backup run in place (overwrites the live target). Returns " +
      "true.",
    args: { runId: t.arg.id({ required: true }) },
    resolve: async (_r, { runId }) => {
      await restoreBackup(runId);
      return true;
    },
  }),
  setBackupScheduleEnabled: t.field({
    type: "Boolean",
    authScopes: { capability: "manage_backups" },
    unauthorizedError: () =>
      "You can’t enable or disable this backup schedule with your role in this team. Ask a team admin for the Manage backups permission.",
    description: "Enable or disable a backup schedule. Returns true.",
    args: {
      id: t.arg.id({ required: true }),
      enabled: t.arg.boolean({ required: true }),
    },
    resolve: async (_r, { id, enabled }) => {
      await toggleBackup(id, enabled);
      return true;
    },
  }),
  updateBackupSchedule: t.field({
    type: "Boolean",
    authScopes: { capability: "manage_backups" },
    unauthorizedError: () =>
      "You can’t edit this backup schedule with your role in this team. Ask a team admin for the Manage backups permission.",
    description:
      "Edit a backup schedule's name, destination, cron and retention. The " +
      "target it backs up is fixed at creation and cannot be changed. Returns " +
      "true.",
    args: {
      id: t.arg.id({ required: true }),
      input: t.arg({ type: UpdateBackupInputType, required: true }),
    },
    resolve: async (_r, { id, input }) => {
      await updateBackup(id, {
        name: input.name,
        destinationId: input.destinationId,
        schedule: input.schedule,
        timezone: input.timezone ?? null,
        retentionCount: input.retentionCount,
      });
      return true;
    },
  }),
  cancelBackupRun: t.field({
    type: "Boolean",
    authScopes: { capability: "manage_backups" },
    unauthorizedError: () =>
      "You can’t cancel this backup run with your role in this team. Ask a team admin for the Manage backups permission.",
    description:
      "Stop a backup that is running: the record settles as canceled and the " +
      "dump is aborted on the host it runs on. Returns false when it had " +
      "already finished.",
    args: { runId: t.arg.id({ required: true }) },
    resolve: (_r, { runId }) => cancelBackupRun(runId),
  }),
  deleteBackupRun: t.field({
    type: "Boolean",
    authScopes: { capability: "delete_backups" },
    unauthorizedError: () =>
      "You can’t delete this backup run with your role in this team. Ask a team admin for the Delete backups permission.",
    description:
      "Permanently delete ONE backup: the artifact at its destination and the " +
      "run record together. Not the schedule (see deleteBackupSchedule) and not the " +
      "target's whole history (see deleteBackupArtifacts). Returns true.",
    args: { runId: t.arg.id({ required: true }) },
    resolve: async (_r, { runId }) => {
      await deleteBackupRun(runId);
      return true;
    },
  }),
  deleteBackupSchedule: t.field({
    type: "Boolean",
    authScopes: { capability: "manage_backups" },
    unauthorizedError: () =>
      "You can’t delete this backup schedule with your role in this team. Ask a team admin for the Manage backups permission.",
    description: "Delete a backup schedule. Returns true.",
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_r, { id }) => {
      await deleteBackup(id);
      return true;
    },
  }),
  deleteBackupArtifacts: t.field({
    type: "Int",
    authScopes: { capability: "delete_backups" },
    unauthorizedError: () =>
      "You can’t delete backups with your role in this team. Ask a team admin for the Delete backups permission.",
    description:
      "Delete ALL of a live target's backup artifacts (across every destination " +
      "it ran to) plus their run records; needs delete_backups. deleteApp and " +
      "deleteDatabase already take a target's backups with it. Returns the " +
      "number removed. Throws if any destination's sweep failed.",
    args: {
      targetKind: t.arg({ type: BackupTargetKindEnum, required: true }),
      targetId: t.arg.id({ required: true }),
    },
    resolve: async (_r, { targetKind, targetId }) => {
      const { deleted, failedDestinations } = await deleteAllBackupArtifacts({
        kind: targetKind,
        targetId,
      });
      if (failedDestinations.length > 0) {
        throw new Error(
          `Could not delete every backup artifact (failed for ` +
            `${failedDestinations.length} destination` +
            `${failedDestinations.length === 1 ? "" : "s"}) - check the ` +
            `destination is reachable and retry.`,
        );
      }
      return deleted;
    },
  }),
}));
