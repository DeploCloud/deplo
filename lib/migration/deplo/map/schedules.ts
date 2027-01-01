import type {
  SourceBackupDestination,
  SourceBackupRun,
  SourceBackupSchedule,
} from "../../model";
import type {
  DeploExport,
  DeploExportBackup,
  DeploExportBackupRun,
  DeploExportCron,
} from "../export-shape";
import { reportText } from "../../report-text";

export function backupsOf(rows: DeploExportBackup[]): SourceBackupSchedule[] {
  return rows.map((b) => ({
    schedule: b.schedule,
    enabled: b.enabled,
    keepLatestCount: b.retentionCount,
    destination: b.destination ? { name: b.destination } : null,
    timezone: b.timezone ?? null,
  }));
}

// Absent from an older source: say so, rather than let its restore points vanish quietly.
export function backupHistoryOf(w: {
  backups: DeploExportBackup[];
  backupRuns?: DeploExportBackupRun[];
}): { backupRuns?: SourceBackupRun[]; notes: string[] } {
  if (w.backupRuns) return { backupRuns: w.backupRuns, notes: [] };
  return {
    notes: w.backups.length > 0 ? [reportText("old.backupHistory")] : [],
  };
}

export function backupDestinationsOf(
  x: DeploExport,
): SourceBackupDestination[] {
  return [
    ...x.destinations.map((d) => ({ kind: "s3" as const, ...d })),
    ...(x.serverDestinations ?? []).map((d) => ({
      kind: "server" as const,
      ...d,
    })),
  ];
}

// A job from an older Deplo arrives as schedule and command alone.
export function cronNotes(w: { crons: DeploExportCron[] }): string[] {
  const bare = w.crons.filter((j) => j.env === undefined).map((j) => j.name);
  return bare.length > 0
    ? [
        reportText("old.cronDetails", {
          names: bare.join(", "),
          count: bare.length,
        }),
      ]
    : [];
}
