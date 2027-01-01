import "server-only";

import { and, eq, sql } from "drizzle-orm";

import { getDb } from "../../db/client";
import {
  cronJobs as cronJobsTable,
  cronRuns as cronRunsTable,
} from "../../db/schema/control-plane/crons";
import { shouldFire } from "../../notify/cooldown";
import { dispatchAlert } from "../../notify/dispatch";
import { localized } from "../../notify/text";
import type { CronRunStatus } from "../../types/cron";
import { RETRY_BACKOFF_MS } from "./deadlines";
import type { InFlightRun } from "./targets";
import { publishTeamChanged } from "../../graphql/pubsub";
import { localizeErrorText } from "../../i18n/error-match";

export const CRON_OUTPUT_TAIL_BYTES = 16 * 1024;

const TRIMMED = "[deplo] earlier output trimmed";

// PostgreSQL text holds no NUL, and a refused write leaves the run "running" for good.
const storable = (s: string): string => s.replaceAll("\0", "");

export function tailOutput(raw: string): string {
  const s = storable(raw);
  // The agent trims first and says so: its marker line is outside the budget.
  const body = s.startsWith(TRIMMED) ? s.slice(s.indexOf("\n") + 1) : s;
  if (body.length <= CRON_OUTPUT_TAIL_BYTES) return s;
  return `${TRIMMED}\n${body.slice(-CRON_OUTPUT_TAIL_BYTES)}`;
}

interface SettleFields {
  exitCode?: number | null;
  stdout?: string;
  stderr?: string;
  error?: string | null;
  // A person stopped it: no failure alert, and the next real failure still alerts.
  quiet?: boolean;
}

export async function settle(
  r: InFlightRun,
  status: Exclude<CronRunStatus, "running">,
  fields: SettleFields = {},
  at: Date = new Date(),
): Promise<boolean> {
  const now = at.toISOString();
  const done = await getDb()
    .update(cronRunsTable)
    .set({
      status,
      finishedAt: now,
      agentJobId: null,
      nextAttemptAt: null,
      ...(fields.exitCode !== undefined ? { exitCode: fields.exitCode } : {}),
      ...(fields.stdout !== undefined
        ? { stdout: tailOutput(fields.stdout) }
        : {}),
      ...(fields.stderr !== undefined
        ? { stderr: tailOutput(fields.stderr) }
        : {}),
      ...(fields.error !== undefined
        ? { error: fields.error && storable(fields.error) }
        : {}),
    })
    .where(
      and(eq(cronRunsTable.id, r.run.id), eq(cronRunsTable.status, "running")),
    )
    .returning({ id: cronRunsTable.id });
  if (done.length === 0) return false;

  await getDb()
    .update(cronJobsTable)
    .set({
      lastRunAt: now,
      lastStatus: status,
      ...(status === "succeeded" ? { lastSuccessAt: now } : {}),
    })
    .where(eq(cronJobsTable.id, r.job.id));

  await pruneRuns(r.job.id, r.job.keepRuns);
  if (!fields.quiet) raiseAlert(r, status, fields);
  publishTeamChanged(r.run.teamId, "cron");
  return true;
}

function raiseAlert(
  r: InFlightRun,
  status: Exclude<CronRunStatus, "running">,
  fields: SettleFields,
): void {
  if (status === "skipped") return;
  if (status === "server_lost") {
    dispatchAlert({
      teamId: r.run.teamId,
      key: "cron_run_lost",
      ...localized((t, locale) => ({
        title: t("crons.lost.title", { name: r.job.name }),
        body: t("crons.lost.body", {
          reason:
            (fields.error && localizeErrorText(locale, fields.error)) ??
            t("crons.lost.reason"),
        }),
      })),
      path: r.target.path,
      appId: r.job.appId,
      dedupe: { id: `cronrun:${r.run.id}`, state: "lost" },
    });
    return;
  }

  const dedupeId = `cron:${r.job.id}`;
  const attempts = r.run.attempt + 1;
  if (status === "succeeded") {
    shouldFire("cron_job_failed", dedupeId, "ok");
    dispatchAlert({
      teamId: r.run.teamId,
      key: "cron_job_succeeded",
      ...localized((t) => ({
        title: t("crons.finished.title", { name: r.job.name }),
        body: t("crons.finished.body", { attempts }),
      })),
      path: r.target.path,
      appId: r.job.appId,
      dedupe: { id: dedupeId, state: "ok" },
    });
    return;
  }
  dispatchAlert({
    teamId: r.run.teamId,
    key: "cron_job_failed",
    ...localized((t, locale) =>
      status === "lost"
        ? {
            title: t("crons.unknown.title", { name: r.job.name }),
            body: t("crons.unknown.body", {
              reason:
                (fields.error && localizeErrorText(locale, fields.error)) ??
                t("crons.unknown.reason"),
            }),
          }
        : {
            title: t("crons.failed.title", { name: r.job.name }),
            body:
              status === "timedout"
                ? t("crons.failed.timedOut", {
                    seconds: r.run.timeoutSeconds,
                    attempts,
                  })
                : t("crons.failed.body", {
                    reason:
                      (fields.error &&
                        localizeErrorText(locale, fields.error)) ??
                      t("crons.failed.exitCode", {
                        code: fields.exitCode ?? "?",
                      }),
                    attempts,
                  }),
          },
    ),
    path: r.target.path,
    appId: r.job.appId,
    dedupe: { id: dedupeId, state: status },
  });
}

export async function settleOrRetry(
  r: InFlightRun,
  status: Exclude<CronRunStatus, "running" | "skipped" | "server_lost">,
  fields: SettleFields,
  at: Date = new Date(),
): Promise<void> {
  // "lost" never retries: the command probably finished and we only stopped watching, so a rerun could double-charge.
  const retryable = status === "failed" || status === "timedout";
  if (retryable && r.run.attempt + 1 < r.run.maxAttempts) {
    await getDb()
      .update(cronRunsTable)
      .set({
        agentJobId: null,
        attempt: r.run.attempt + 1,
        nextAttemptAt: new Date(at.getTime() + RETRY_BACKOFF_MS).toISOString(),
        exitCode: fields.exitCode ?? null,
        stdout: tailOutput(fields.stdout ?? ""),
        stderr: tailOutput(fields.stderr ?? ""),
        error: fields.error ? storable(fields.error) : null,
      })
      .where(
        and(
          eq(cronRunsTable.id, r.run.id),
          eq(cronRunsTable.status, "running"),
        ),
      );
    return;
  }
  await settle(r, status, fields, at);
}

async function pruneRuns(jobId: string, keepRuns: number): Promise<void> {
  await getDb().execute(sql`
    delete from ${cronRunsTable}
    where ${cronRunsTable.jobId} = ${jobId}
      and ${cronRunsTable.status} <> 'running'
      and ${cronRunsTable.id} not in (
        select id from ${cronRunsTable}
        where ${cronRunsTable.jobId} = ${jobId}
        order by ${cronRunsTable.seq} desc
        limit ${keepRuns}
      )`);
}
