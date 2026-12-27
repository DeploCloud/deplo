import "server-only";

import { and, desc, eq, inArray } from "drizzle-orm";

import { getDb } from "../../db/client";
import {
  backups as backupsTable,
  backupRuns as backupRunsTable,
} from "../../db/schema/control-plane/backups";
import { assembleBackup, backupToRow } from "../backup-rows";
import { newId, nowIso } from "../../ids";
import {
  reachesWholeTeam,
  requireActiveTeamId,
  requireCapability,
  requireMembership,
} from "../../membership";
import { recordActivity } from "../activity";
import { activityText } from "../../i18n/activity-text";
import { actorName } from "../members/activity-actor";
import { requireAppCapability } from "../node-access";
import { loadAppGraph, loadTeamApp } from "../app-graph-load";
import {
  spreadDailySchedule,
  backupTooFrequent,
  DEFAULT_SCHEDULE,
  isValidSchedule,
} from "../../schedule";
import { canonicalTimeZone } from "../../crons/cron-tz";
import {
  databaseFor,
  databaseServerId,
  destinationExists,
  destinationNameFor,
  loadBackup,
} from "./target-lookup";
import { filterBackupsToScope, requireBackupCapability } from "./target-access";
import type { Backup, BackupTargetKind } from "../../types/backup";
import type { DatabaseType } from "../../types/database";
import { userError } from "../../i18n/user-error";

const MAX_RETENTION_COUNT = 365;

function clampRetention(count: number): number {
  return Math.min(MAX_RETENTION_COUNT, Math.max(1, count || 7));
}

export interface BackupDTO extends Backup {
  databaseName: string | null;
  serviceName: string | null;
  destinationName: string;
  lastSizeBytes: number | null;
  databaseType: DatabaseType | null;
  databaseLogo: string | null;
  serviceLogo: string | null;
  serviceSlug: string | null;
  targetServerId: string | null;
}

async function toDTO(
  b: Backup,
  lastSizeBytes: number | null = null,
): Promise<BackupDTO> {
  const app = b.appId ? await loadAppGraph(b.appId) : null;
  const database = await databaseFor(b.databaseId, b.teamId);
  return {
    ...b,
    lastSizeBytes,
    databaseName: database?.name ?? null,
    databaseType: database?.type ?? null,
    databaseLogo: database?.logo ?? null,
    serviceName: app?.name ?? null,
    serviceLogo: app?.logo ?? null,
    serviceSlug: app?.slug ?? null,
    destinationName: await destinationNameFor(b.destinationId, b.teamId),
    targetServerId: b.appId
      ? (app?.serverId ?? null)
      : b.databaseId
        ? await databaseServerId(b.databaseId, b.teamId)
        : null,
  };
}

export async function listBackups(): Promise<BackupDTO[]> {
  const teamId = await requireActiveTeamId();
  const rows = await getDb()
    .select()
    .from(backupsTable)
    .where(eq(backupsTable.teamId, teamId))
    .orderBy(desc(backupsTable.createdAt));
  const scoped = await filterBackupsToScope(rows.map(assembleBackup));
  const sizes = await newestArtifactSizes(
    teamId,
    scoped.map((b) => b.id),
  );
  return Promise.all(scoped.map((b) => toDTO(b, sizes.get(b.id) ?? null)));
}

async function newestArtifactSizes(
  teamId: string,
  ids: string[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (ids.length === 0) return out;
  const rows = await getDb()
    .selectDistinctOn([backupRunsTable.backupId], {
      backupId: backupRunsTable.backupId,
      sizeBytes: backupRunsTable.sizeBytes,
    })
    .from(backupRunsTable)
    .where(
      and(
        eq(backupRunsTable.teamId, teamId),
        eq(backupRunsTable.status, "success"),
        inArray(backupRunsTable.backupId, ids),
      ),
    )
    .orderBy(backupRunsTable.backupId, desc(backupRunsTable.seq));
  for (const r of rows) if (r.backupId) out.set(r.backupId, r.sizeBytes);
  return out;
}

function normalizeSchedule(schedule: string, seed: string): string {
  const expr = (schedule || spreadDailySchedule(seed)).trim();
  if (!isValidSchedule(expr))
    throw userError("backups.schedule.invalid", {
      cron: expr.trim(),
      example: DEFAULT_SCHEDULE,
    });
  if (backupTooFrequent(expr)) throw userError("backups.schedule.tooFrequent");
  return expr;
}

function normalizeTimezone(tz: string | null | undefined): string {
  const raw = (tz ?? "").trim();
  if (!raw) return "UTC";
  const canonical = canonicalTimeZone(raw);
  if (!canonical)
    throw userError("backups.schedule.timezone", { timezone: raw });
  return canonical;
}

export async function createBackup(input: {
  name: string;
  targetKind?: BackupTargetKind;
  databaseId: string | null;
  appId?: string | null;
  destinationId: string;
  schedule: string;
  timezone?: string | null;
  retentionCount: number;
  enabled?: boolean;
}): Promise<BackupDTO> {
  const { membership } =
    (input.targetKind ?? "database") === "app" && input.appId
      ? await requireAppCapability(input.appId, "manage_backups")
      : await requireCapability("manage_backups");
  const teamId = membership.teamId;
  const actor = await actorName();
  if (!input.name.trim()) throw userError("backups.nameRequired");
  if (!input.destinationId) throw userError("backups.destinationRequired");
  const schedule = normalizeSchedule(
    input.schedule,
    input.appId ?? input.databaseId ?? "",
  );
  const timezone = normalizeTimezone(input.timezone);

  const targetKind: BackupTargetKind = input.targetKind ?? "database";
  const appId = input.appId ?? null;
  const databaseId = input.databaseId ?? null;

  if (!(await destinationExists(input.destinationId, teamId)))
    throw userError("backups.destinationRequired");
  if (targetKind === "database") {
    if (!databaseId) throw userError("backups.databaseRequired");
    if (!(await reachesWholeTeam()) || !(await databaseFor(databaseId, teamId)))
      throw userError("databases.notFound");
  } else {
    if (!appId) throw userError("backups.appRequired");
    if (!(await loadTeamApp(appId, teamId))) throw userError("apps.notFound");
  }

  const b: Backup = {
    id: newId("bkp"),
    teamId,
    name: input.name.trim(),
    targetKind,
    databaseId: targetKind === "database" ? databaseId : null,
    appId: targetKind === "app" ? appId : null,
    destinationId: input.destinationId,
    schedule,
    timezone,
    retentionCount: clampRetention(input.retentionCount),
    lastRunAt: null,
    lastStatus: "never",
    enabled: input.enabled ?? true,
    createdAt: nowIso(),
  };
  await getDb().insert(backupsTable).values(backupToRow(b));
  await recordActivity(
    "backup",
    activityText("backups.scheduleCreated", { name: b.name }),
    actor,
    b.appId,
    teamId,
    null,
    b.databaseId,
  );
  return await toDTO(b);
}

export async function toggleBackup(
  id: string,
  enabled: boolean,
): Promise<void> {
  const teamId = await requireActiveTeamId();
  const b = await loadBackup(id, teamId);
  if (!b) throw userError("notFound");
  await requireBackupCapability(b, "manage_backups");
  await getDb()
    .update(backupsTable)
    .set({ enabled, ...(enabled ? {} : { queuedAt: null, secondTry: false }) })
    .where(and(eq(backupsTable.id, id), eq(backupsTable.teamId, teamId)));
  await recordActivity(
    "backup",
    activityText(enabled ? "backups.resumed" : "backups.paused", {
      name: b.name,
    }),
    await actorName(),
    b.appId,
    teamId,
    null,
    b.databaseId,
  );
}

export async function updateBackup(
  id: string,
  input: {
    name: string;
    destinationId: string;
    schedule: string;
    /** Left out, the schedule keeps the ones it has. */
    timezone?: string | null;
    retentionCount?: number;
  },
): Promise<BackupDTO> {
  const { membership } = await requireMembership();
  const teamId = membership.teamId;
  const actor = await actorName();
  if (!input.name.trim()) throw userError("backups.nameRequired");
  if (!input.destinationId) throw userError("backups.destinationRequired");
  const schedule = normalizeSchedule(input.schedule, id);

  if (!(await destinationExists(input.destinationId, teamId)))
    throw userError("backups.destinationRequired");

  const cur = await loadBackup(id, teamId);
  if (!cur) throw userError("notFound");
  await requireBackupCapability(cur, "manage_backups");

  const updated = await getDb()
    .update(backupsTable)
    .set({
      name: input.name.trim(),
      destinationId: input.destinationId,
      schedule,
      timezone: normalizeTimezone(input.timezone ?? cur.timezone),
      retentionCount:
        input.retentionCount === undefined
          ? cur.retentionCount
          : clampRetention(input.retentionCount),
    })
    .where(and(eq(backupsTable.id, id), eq(backupsTable.teamId, teamId)))
    .returning();
  if (updated.length === 0) throw userError("notFound");
  const b = assembleBackup(updated[0]!);
  await recordActivity(
    "backup",
    activityText("backups.scheduleUpdated", { name: b.name }),
    actor,
    b.appId,
    teamId,
    null,
    b.databaseId,
  );
  return await toDTO(b);
}

export async function deleteBackup(id: string): Promise<void> {
  const teamId = await requireActiveTeamId();
  const b = await loadBackup(id, teamId);
  if (!b) throw userError("notFound");
  await requireBackupCapability(b, "manage_backups");
  await getDb().transaction(async (tx) => {
    // Without its schedule a run would count as a manual one, and the next manual backup would prune it.
    await tx
      .update(backupRunsTable)
      .set({ scheduleGoneAt: nowIso() })
      .where(eq(backupRunsTable.backupId, id));
    await tx
      .delete(backupsTable)
      .where(and(eq(backupsTable.id, id), eq(backupsTable.teamId, teamId)));
  });
  await recordActivity(
    "backup",
    activityText("backups.deleted", { name: b.name }),
    await actorName(),
    b.appId,
    teamId,
    null,
    b.databaseId,
  );
}
