import "server-only";

import { and, desc, eq } from "drizzle-orm";

import { getCurrentUser } from "../../auth/current-user";
import { getDb } from "../../db/client";
import { cronRuns as cronRunsTable } from "../../db/schema/control-plane/crons";
import { requireActiveTeamId } from "../../membership";
import { cancelRun, runJobNow } from "../../crons/runner/fire";
import {
  loadInFlightRun,
  loadSchedulableJob,
} from "../../crons/runner/targets";
import { userError } from "../../i18n/user-error";
import { recordActivity } from "../activity";
import { activityText } from "../../i18n/activity-text";
import { type CronRunDTO, toRunDTO } from "./dto";
import { gateJob } from "./gates";
import { MAX_KEEP_RUNS } from "./job-validate";

// Gated on manage_crons and not view: stdout can hold anything the command printed, the job's environment included.
export async function listCronRuns(
  jobId: string,
  limit = 50,
): Promise<CronRunDTO[]> {
  await gateJob(jobId);
  const rows = await getDb()
    .select()
    .from(cronRunsTable)
    .where(eq(cronRunsTable.jobId, jobId))
    .orderBy(desc(cronRunsTable.seq))
    .limit(Math.min(Math.max(limit, 1), MAX_KEEP_RUNS));
  return rows.map(toRunDTO);
}

export async function runCronJobNow(jobId: string): Promise<CronRunDTO> {
  const { job, teamId, targetEnabled } = await gateJob(jobId);
  if (!targetEnabled) {
    throw userError("crons.switchedOff");
  }
  const user = await getCurrentUser();
  const actor = user?.name ?? "Deplo";
  const schedulable = await loadSchedulableJob(jobId);
  if (!schedulable) throw userError("crons.notFound");

  const r = await runJobNow(schedulable, actor);
  await recordActivity(
    "cron",
    activityText("crons.ran", { name: job.name }),
    actor,
    job.appId,
    teamId,
    null,
    job.databaseId,
  );
  const rows = await getDb()
    .select()
    .from(cronRunsTable)
    .where(eq(cronRunsTable.id, r.run.id))
    .limit(1);
  return toRunDTO(rows[0] ?? r.run);
}

export async function cancelCronRun(runId: string): Promise<void> {
  const teamId = await requireActiveTeamId();
  const r = await loadInFlightRun(runId);
  if (!r || r.run.teamId !== teamId) {
    const [done] = await getDb()
      .select({ id: cronRunsTable.id })
      .from(cronRunsTable)
      .where(and(eq(cronRunsTable.id, runId), eq(cronRunsTable.teamId, teamId)))
      .limit(1);
    throw userError(done ? "crons.runFinished" : "crons.runNotFound");
  }
  await gateJob(r.job.id);
  const user = await getCurrentUser();
  const actor = user?.name ?? "Deplo";
  await cancelRun(r, actor);
  await recordActivity(
    "cron",
    activityText("crons.stoppedRun", { name: r.job.name }),
    actor,
    r.job.appId,
    teamId,
    null,
    r.job.databaseId,
  );
}

// Deleting a job stops what it is running, or the command would outlive every way to see or stop it.
export async function stopRunsOf(jobId: string, actor: string): Promise<void> {
  const running = await getDb()
    .select({ id: cronRunsTable.id })
    .from(cronRunsTable)
    .where(
      and(eq(cronRunsTable.jobId, jobId), eq(cronRunsTable.status, "running")),
    );
  for (const { id } of running) {
    const r = await loadInFlightRun(id);
    if (r) await cancelRun(r, actor);
  }
}
