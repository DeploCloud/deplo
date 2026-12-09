import "server-only";

import { cronJobs as cronJobsTable } from "../../db/schema/control-plane/crons";
import { DEFAULT_SCHEDULE, isValidSchedule } from "../../schedule";
import { canonicalTimeZone, nextCronRunInZone } from "../../crons/cron-tz";
import { userError } from "../../i18n/user-error";
import type { JobRow } from "./dto";

const MAX_TIMEOUT_SECONDS = 24 * 60 * 60;
const MAX_TOTAL_SECONDS = 24 * 60 * 60;
const MIN_KEEP_RUNS = 10;
export const MAX_KEEP_RUNS = 500;
const MAX_ATTEMPTS = 4;
const NEVER_FIRES_DAYS = 4 * 366;

export interface CronJobInput {
  name?: string;
  description?: string | null;
  service?: string | null;
  schedule?: string;
  timezone?: string;
  shell?: string;
  command?: string;
  enabled?: boolean;
  timeoutSeconds?: number;
  maxAttempts?: number;
  overlap?: string;
  keepRuns?: number;
  workdir?: string | null;
  user?: string | null;
  env?: { key: string; value: string | null }[];
}

export function buildPatch(
  input: CronJobInput,
  current?: JobRow,
): Partial<typeof cronJobsTable.$inferInsert> {
  const patch: Partial<typeof cronJobsTable.$inferInsert> = {};

  if (input.name !== undefined) {
    const name = input.name.trim();
    if (!name) throw userError("crons.name.required");
    if (name.length > 80) throw userError("crons.name.tooLong", { max: 80 });
    patch.name = name;
  }
  if (input.description !== undefined) {
    patch.description = (input.description ?? "").trim().slice(0, 500);
  }
  if (input.service !== undefined) {
    patch.service = (input.service ?? "").trim() || null;
  }
  if (input.schedule !== undefined) {
    const schedule = input.schedule.trim().replace(/\s+/g, " ");
    // The scheduler treats an unparseable expression as never matching, so a stored one is a job the UI calls enabled that never runs.
    if (!isValidSchedule(schedule))
      throw userError("crons.schedule.invalid", {
        cron: schedule,
        example: DEFAULT_SCHEDULE,
      });
    patch.schedule = schedule;
  }
  if (input.timezone !== undefined) {
    const tz = canonicalTimeZone(input.timezone);
    if (!tz) {
      throw userError("crons.timezone", { timezone: input.timezone.trim() });
    }
    patch.timezone = tz;
  }
  if (input.shell !== undefined) {
    if (input.shell !== "sh" && input.shell !== "bash") {
      throw userError("crons.shell");
    }
    patch.shell = input.shell;
  }
  if (input.command !== undefined) {
    const command = input.command.trim();
    if (!command) throw userError("crons.command.required");
    if (command.length > 8000) {
      throw userError("crons.command.tooLong", { max: 8000 });
    }
    patch.command = command;
  }
  if (input.enabled !== undefined) patch.enabled = Boolean(input.enabled);
  if (input.overlap !== undefined) {
    if (input.overlap !== "skip" && input.overlap !== "allow") {
      throw userError("crons.overlap");
    }
    patch.overlap = input.overlap;
  }
  if (input.keepRuns !== undefined) {
    if (input.keepRuns < MIN_KEEP_RUNS || input.keepRuns > MAX_KEEP_RUNS) {
      throw userError("crons.keepRuns", {
        min: MIN_KEEP_RUNS,
        max: MAX_KEEP_RUNS,
      });
    }
    patch.keepRuns = Math.trunc(input.keepRuns);
  }
  if (input.workdir !== undefined) {
    const workdir = (input.workdir ?? "").trim();
    if (workdir && !/^\/[\w./@+-]*$/.test(workdir))
      throw userError("crons.workdir");
    patch.workdir = workdir || null;
  }
  if (input.user !== undefined) {
    const user = (input.user ?? "").trim();
    if (user && !/^[\w.-]+(:[\w.-]+)?$/.test(user))
      throw userError("crons.runAs");
    patch.user = user || null;
  }

  if (input.timeoutSeconds !== undefined) {
    if (
      input.timeoutSeconds < 1 ||
      input.timeoutSeconds > MAX_TIMEOUT_SECONDS
    ) {
      throw userError("crons.timeout");
    }
    patch.timeoutSeconds = Math.trunc(input.timeoutSeconds);
  }
  if (input.maxAttempts !== undefined) {
    if (input.maxAttempts < 1 || input.maxAttempts > MAX_ATTEMPTS) {
      throw userError("crons.attempts", { max: MAX_ATTEMPTS });
    }
    patch.maxAttempts = Math.trunc(input.maxAttempts);
  }

  if (patch.schedule !== undefined || patch.timezone !== undefined) {
    const schedule = patch.schedule ?? current?.schedule;
    const tz = patch.timezone ?? current?.timezone ?? "UTC";
    if (
      schedule &&
      !nextCronRunInZone(schedule, new Date(), tz, NEVER_FIRES_DAYS)
    ) {
      throw userError("crons.schedule.never");
    }
  }

  const timeout = patch.timeoutSeconds ?? current?.timeoutSeconds ?? 3600;
  const attempts = patch.maxAttempts ?? current?.maxAttempts ?? 1;
  // The timeout is PER ATTEMPT, so their product is the honest worst case a retrying run holds the job's slot for.
  if (timeout * attempts > MAX_TOTAL_SECONDS) {
    throw userError("crons.overBudget", {
      attempts,
      minutes: Math.round(timeout / 60),
      hours: Math.round((timeout * attempts) / 3600),
    });
  }
  return patch;
}
