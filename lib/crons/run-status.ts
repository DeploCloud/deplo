import type { Messages } from "../i18n/catalog";
import type { CronRunStatus } from "../types/cron";

type Crons = Messages["crons"];

export interface CronRunStatusMeta {
  variant: "success" | "destructive" | "warning" | "muted";
  // Keys under crons.runStatus and crons.runNote.
  label: keyof Crons["runStatus"];
  note?: keyof Crons["runNote"];
}

/** How each run status reads, in the job list and in a run's history. */
export const CRON_RUN_STATUS: Record<CronRunStatus, CronRunStatusMeta> = {
  running: { variant: "warning", label: "running" },
  succeeded: { variant: "success", label: "succeeded" },
  failed: { variant: "destructive", label: "failed" },
  timedout: { variant: "destructive", label: "timedout", note: "timedout" },
  skipped: { variant: "muted", label: "skipped", note: "skipped" },
  lost: { variant: "warning", label: "lost", note: "lost" },
  server_lost: { variant: "warning", label: "serverLost", note: "serverLost" },
};
