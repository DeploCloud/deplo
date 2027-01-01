import "server-only";

import { randomBytes } from "node:crypto";

import { and, eq } from "drizzle-orm";

import { decryptSecretOrThrow } from "../../crypto";
import { getDb } from "../../db/client";
import {
  cronJobEnv as cronJobEnvTable,
  cronRuns as cronRunsTable,
} from "../../db/schema/control-plane/crons";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { AgentUnreachableError } from "../../infra/agent-client/errors";
import { agentMessage, connectFn } from "./agent";
import { deadlineOf, STALE_CLAIM_MS } from "./deadlines";
import { settle, settleOrRetry } from "./outcome";
import type { CronTarget, InFlightRun, JobRow } from "./targets";
import { listInFlightRuns, retryStopped, serverOf } from "./targets";
import { userError } from "../../i18n/user-error";

// A job still going when the ladder runs out holds its launch slot this long, then the reaper has it.
let quickFinishPolls = [150, 250, 350, 500];

export function __setQuickFinishPolls(ms: number[]): void {
  quickFinishPolls = ms;
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

async function jobEnv(
  jobId: string,
): Promise<{ name: string; value: string }[]> {
  const rows = await getDb()
    .select({ key: cronJobEnvTable.key, valueEnc: cronJobEnvTable.valueEnc })
    .from(cronJobEnvTable)
    .where(eq(cronJobEnvTable.jobId, jobId));
  return rows.map((r) => ({
    name: r.key,
    value: decryptSecretOrThrow(r.valueEnc, `The variable ${r.key}`),
  }));
}

async function resolveContainer(
  conn: AgentConnection,
  { job, target }: { job: JobRow; target: CronTarget },
): Promise<{ name: string; image: string } | null> {
  const instances = await conn.listInstances(target.projectId, target.slug, "");
  const running = instances.filter((i) => i.running);
  const pick = job.service
    ? running.find((i) => i.service === job.service)
    : (running.find((i) => i.service === target.primaryService) ?? running[0]);
  return pick ? { name: pick.name, image: pick.image } : null;
}

export async function startAttempt(
  conn: AgentConnection,
  r: InFlightRun,
  at: Date = new Date(),
): Promise<void> {
  let container: { name: string; image: string } | null;
  try {
    container = await resolveContainer(conn, r);
  } catch (e) {
    await settleOrRetry(r, "failed", { error: agentMessage(e) }, at);
    return;
  }
  if (!container) {
    await settle(
      r,
      "skipped",
      {
        error: r.job.service
          ? userError("crons.run.serviceStopped", { service: r.job.service })
              .message
          : userError("crons.run.stopped").message,
      },
      at,
    );
    return;
  }

  try {
    const env = await jobEnv(r.job.id);
    const jobId = randomBytes(12).toString("hex");
    // No answer is not a refusal: the command may be running, so the run is followed by its handle, never tried again.
    const { agentJobId, lost } = await conn
      .startJob({
        projectId: r.target.projectId,
        container: container.name,
        image: container.image,
        shell: r.job.shell,
        command: r.run.command,
        timeoutSeconds: r.run.timeoutSeconds,
        workdir: r.job.workdir ?? "",
        user: r.job.user ?? "",
        env,
        jobId,
      })
      .then(
        (id) => ({ agentJobId: id, lost: null }),
        (e) => {
          if (!(e instanceof AgentUnreachableError)) throw e;
          const error = userError("crons.run.maybeRan", {
            error: agentMessage(e),
          }).message;
          return { agentJobId: jobId, lost: error };
        },
      );
    const linked = await getDb()
      .update(cronRunsTable)
      .set({
        agentJobId,
        serverId: r.target.serverId,
        container: container.name,
        nextAttemptAt: null,
        error: lost,
      })
      .where(
        and(
          eq(cronRunsTable.id, r.run.id),
          eq(cronRunsTable.status, "running"),
        ),
      )
      .returning({ id: cronRunsTable.id });
    // Stopped or deleted during the launch, when it had no job to kill yet.
    if (linked.length === 0) {
      await conn.killJob(agentJobId).catch(() => {});
      return;
    }
    if (lost) return;

    const started: InFlightRun = {
      ...r,
      run: {
        ...r.run,
        agentJobId,
        serverId: r.target.serverId,
        container: container.name,
        nextAttemptAt: null,
        error: null,
      },
    };
    let elapsed = 0;
    for (const ms of quickFinishPolls) {
      await sleep(ms);
      elapsed += ms;
      const inFlight = await reapOne(
        conn,
        started,
        new Date(at.getTime() + elapsed),
      ).catch(() => false);
      if (!inFlight) return;
    }
  } catch (e) {
    await settleOrRetry(r, "failed", { error: agentMessage(e) }, at);
  }
}

export async function reapInFlightRuns(
  now: Date,
  heartbeat: () => Promise<boolean> = async () => true,
): Promise<void> {
  const runs = await listInFlightRuns();
  const byServer = new Map<string, InFlightRun[]>();
  for (const r of runs) {
    const serverId = serverOf(r);
    const list = byServer.get(serverId);
    if (list) list.push(r);
    else byServer.set(serverId, [r]);
  }

  for (const [serverId, group] of byServer) {
    if (!(await heartbeat())) return;

    let conn: AgentConnection;
    try {
      conn = await connectFn(serverId);
    } catch (e) {
      for (const r of group) {
        if (now.getTime() > deadlineOf(r.run)) {
          await settle(
            r,
            "lost",
            {
              error: userError("crons.run.timedOutUnreachable", {
                error: agentMessage(e),
              }).message,
            },
            now,
          );
        }
      }
      continue;
    }

    try {
      for (const r of group) {
        try {
          await reapOne(conn, r, now);
        } catch (e) {
          console.warn(
            `[crons] reaping run ${r.run.id} failed: ${agentMessage(e)}`,
          );
        }
      }
    } finally {
      conn.close();
    }
  }
}

async function reapOne(
  conn: AgentConnection,
  r: InFlightRun,
  now: Date,
): Promise<boolean> {
  if (!r.run.agentJobId) {
    if (r.run.nextAttemptAt) {
      if (now < new Date(r.run.nextAttemptAt)) return true;
      const why = await retryStopped(r);
      if (why) {
        await settle(
          r,
          "failed",
          {
            error: (r.run.error
              ? userError("crons.run.notRetriedAfter", {
                  error: r.run.error,
                  why,
                })
              : userError("crons.run.notRetried", { why })
            ).message,
            quiet: true,
          },
          now,
        );
        return false;
      }
    } else {
      // A fresh claim is its launcher's to start; launching it here too would run it twice.
      if (now.getTime() - Date.parse(r.run.startedAt) <= STALE_CLAIM_MS)
        return true;
      // Claimed but never launched: Deplo stopped mid-fire, and launching it now is the catch-up ADR-0018 rules out.
      await settle(
        r,
        "skipped",
        { error: userError("crons.run.neverStarted").message },
        now,
      );
      return false;
    }
    await startAttempt(conn, r, now);
    return false;
  }

  const poll = await conn.pollJob(r.run.agentJobId);
  if (!poll.found) {
    await settle(
      r,
      "lost",
      {
        error: r.run.error ?? userError("crons.run.agentRestarted").message,
      },
      now,
    );
    return false;
  }

  if (poll.running) {
    if (now.getTime() <= deadlineOf(r.run)) return true;
    await conn.killJob(r.run.agentJobId).catch(() => {});
    await settleOrRetry(
      r,
      "timedout",
      {
        error: userError("crons.run.timedOut", {
          seconds: r.run.timeoutSeconds,
        }).message,
      },
      now,
    );
    return false;
  }

  const status: "succeeded" | "failed" | "timedout" = poll.timedOut
    ? "timedout"
    : poll.exitCode === 0
      ? "succeeded"
      : "failed";
  if (status === "succeeded") {
    await settle(
      r,
      "succeeded",
      {
        exitCode: poll.exitCode,
        stdout: poll.stdout,
        stderr: poll.stderr,
        error: null,
      },
      now,
    );
    return false;
  }
  await settleOrRetry(
    r,
    status,
    {
      exitCode: poll.exitCode,
      stdout: poll.stdout,
      stderr: poll.stderr,
      error:
        poll.exitCode === -1
          ? poll.stderr.trim() || userError("crons.run.notStarted").message
          : null,
    },
    now,
  );
  return false;
}
