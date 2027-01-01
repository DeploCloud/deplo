import "server-only";

import { and, eq, ne } from "drizzle-orm";

import { getDb } from "../../db/client";
import { cronRuns as cronRunsTable } from "../../db/schema/control-plane/crons";
import { newId } from "../../ids";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { cronMatchesInZone, dedupeKeyFor } from "../cron-tz";
import { agentMessage, connectFn } from "./agent";
import { startAttempt } from "./attempt";
import { settle, settleOrRetry } from "./outcome";
import type { InFlightRun, SchedulableJob } from "./targets";
import { listSchedulableJobs, serverOf } from "./targets";
import { publishTeamChanged } from "../../graphql/pubsub";
import { mapLimit } from "../../utils";
import { userError } from "../../i18n/user-error";

async function hasOtherRunningRun(
  jobId: string,
  exceptId: string,
): Promise<boolean> {
  const rows = await getDb()
    .select({ id: cronRunsTable.id })
    .from(cronRunsTable)
    .where(
      and(
        eq(cronRunsTable.jobId, jobId),
        eq(cronRunsTable.status, "running"),
        ne(cronRunsTable.id, exceptId),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

interface ClaimOptions {
  trigger: "schedule" | "manual";
  actor: string;
  dedupeKey?: string;
}

export async function claimRun(
  { job, target }: SchedulableJob,
  scheduledFor: Date,
  opts: ClaimOptions,
  at: Date = new Date(),
): Promise<InFlightRun | null> {
  const now = at.toISOString();
  const inserted = await getDb()
    .insert(cronRunsTable)
    .values({
      id: newId("cronrun"),
      teamId: job.teamId,
      jobId: job.id,
      status: "running",
      trigger: opts.trigger,
      actor: opts.actor,
      scheduledFor: scheduledFor.toISOString(),
      dedupeKey:
        opts.dedupeKey ??
        dedupeKeyFor(job.schedule, scheduledFor, job.timezone),
      startedAt: now,
      attempt: 0,
      command: job.command,
      timeoutSeconds: job.timeoutSeconds,
      maxAttempts: job.maxAttempts,
    })
    .onConflictDoNothing()
    .returning();
  const run = inserted[0];
  if (!run) return null;
  publishTeamChanged(job.teamId, "cron");
  return { run, job, target };
}

// One slow server or launch holds only itself, never every other team's minute.
const SERVERS_AT_ONCE = 4;
const LAUNCHES_AT_ONCE = 4;

/** Reap must run before this: the overlap rule reads the running rows. Several matching minutes fire once, on the last.
 *  False when the lease went mid-way: the rest of these minutes are still owed. */
export async function fireDueJobs(
  minutes: Date[],
  heartbeat: () => Promise<boolean> = async () => true,
): Promise<boolean> {
  const now = minutes[minutes.length - 1] ?? new Date();
  const due = new Map<
    string,
    { schedulable: SchedulableJob; fireAt: Date }[]
  >();
  for (const schedulable of await listSchedulableJobs()) {
    const { job, target } = schedulable;
    try {
      const fireAt = minutes
        .filter((m) => cronMatchesInZone(job.schedule, m, job.timezone))
        .pop();
      if (!fireAt) continue;
      const here = due.get(target.serverId) ?? [];
      due.set(target.serverId, [...here, { schedulable, fireAt }]);
    } catch (e) {
      console.warn(`[crons] job ${job.id} failed to fire: ${agentMessage(e)}`);
    }
  }

  let held = true;
  await mapLimit([...due], SERVERS_AT_ONCE, async ([serverId, jobs]) => {
    const claimed: InFlightRun[] = [];
    for (const { schedulable, fireAt } of jobs) {
      if (!held || !(await heartbeat())) {
        held = false;
        break;
      }
      try {
        const r = await claimDue(schedulable, fireAt, now);
        if (r) claimed.push(r);
      } catch (e) {
        console.warn(
          `[crons] job ${schedulable.job.id} failed to fire: ${agentMessage(e)}`,
        );
      }
    }
    if (claimed.length > 0) await launch(serverId, claimed, now);
  });
  return held;
}

/** The run to launch, or null when the minute already ran or the overlap rule skips it. */
async function claimDue(
  schedulable: SchedulableJob,
  fireAt: Date,
  now: Date,
): Promise<InFlightRun | null> {
  const { job } = schedulable;
  const r = await claimRun(
    schedulable,
    fireAt,
    { trigger: "schedule", actor: "Scheduler" },
    now,
  );
  if (!r) return null;
  if (job.overlap === "skip" && (await hasOtherRunningRun(job.id, r.run.id))) {
    await settle(
      r,
      "skipped",
      { error: userError("crons.run.previousRunning").message },
      now,
    );
    return null;
  }
  return r;
}

async function launch(
  serverId: string,
  runs: InFlightRun[],
  now: Date,
): Promise<void> {
  const each = (fn: (r: InFlightRun) => Promise<void>) =>
    mapLimit(runs, LAUNCHES_AT_ONCE, (r) =>
      fn(r).catch((e) =>
        console.warn(
          `[crons] job ${r.job.id} failed to fire: ${agentMessage(e)}`,
        ),
      ),
    );
  let conn: AgentConnection;
  try {
    conn = await connectFn(serverId);
  } catch (e) {
    await each((r) =>
      settleOrRetry(r, "failed", { error: agentMessage(e) }, now),
    );
    return;
  }
  try {
    await each((r) => startAttempt(conn, r, now));
  } finally {
    conn.close();
  }
}

export async function runJobNow(
  schedulable: SchedulableJob,
  actor: string,
): Promise<InFlightRun> {
  const at = new Date();
  const r = await claimRun(schedulable, at, {
    trigger: "manual",
    actor,
    dedupeKey: `manual:${at.toISOString()}`,
  });
  if (!r) throw userError("crons.run.alreadyStarting");

  if (
    schedulable.job.overlap === "skip" &&
    (await hasOtherRunningRun(schedulable.job.id, r.run.id))
  ) {
    await settle(
      r,
      "skipped",
      { error: userError("crons.run.previousRunning").message },
      at,
    );
    return r;
  }

  let conn: AgentConnection;
  try {
    conn = await connectFn(schedulable.target.serverId);
  } catch (e) {
    await settle(r, "failed", { error: agentMessage(e) }, at);
    throw new Error(agentMessage(e));
  }
  try {
    await startAttempt(conn, r, at);
  } finally {
    conn.close();
  }
  return r;
}

export async function cancelRun(r: InFlightRun, actor: string): Promise<void> {
  let stopped = true;
  if (r.run.agentJobId) {
    try {
      const conn = await connectFn(serverOf(r));
      try {
        await conn.killJob(r.run.agentJobId);
      } finally {
        conn.close();
      }
    } catch (e) {
      stopped = false;
      console.warn(
        `[deplo] cron run ${r.run.id} could not be stopped on its server:`,
        e,
      );
    }
  }
  await settle(r, "failed", {
    error: userError(
      stopped ? "crons.run.stoppedBy" : "crons.run.stoppedByUnsure",
      { actor },
    ).message,
    quiet: true,
  });
}
