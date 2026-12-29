import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import {
  cronJobs as cronJobsTable,
  cronRuns as cronRunsTable,
} from "../db/schema/control-plane/crons";
import { apps as appsTable } from "../db/schema/control-plane/apps";
import { teams as teamsTable } from "../db/schema/control-plane/identity";
import { seedIdentity, TEAM_A, USER_1 } from "../data/identity-test-helpers";
import { seedApp, seedServer } from "../data/app-graph-test-helpers";
import {
  enableCrons,
  FakeAgent,
  runsOf,
  seedCronJob,
  TRUNCATE_CRONS,
} from "../data/crons/cron-test-helpers";
import { __resetCronConnector, __setCronConnector } from "./runner/agent";
import { __setQuickFinishPolls, reapInFlightRuns } from "./runner/attempt";
import { RETRY_BACKOFF_MS, STALE_CLAIM_MS } from "./runner/deadlines";
import { fireDueJobs } from "./runner/fire";
import { CRON_OUTPUT_TAIL_BYTES, tailOutput } from "./runner/outcome";
import { shouldFire } from "../notify/cooldown";
import { AgentUnreachableError } from "../infra/agent-client/errors";

let db: TestDb;
let pg: PGlite;
let agent: FakeAgent;

const MINUTE = new Date("2026-07-15T01:00:00.000Z");

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetCronConnector();
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(`${TRUNCATE_CRONS}
    truncate table app_build_method_settings, app_build, apps, servers,
      users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  await seedServer(db);
  await seedApp(db, { id: "prj_1", slug: "web" });
  await enableCrons(db, "app", "prj_1");
  agent = new FakeAgent();
  __setCronConnector(agent.connector);
  __setQuickFinishPolls([]);
});

const oneRun = async (jobId: string) => {
  const rows = await runsOf(db, jobId);
  assert.equal(rows.length, 1, `expected exactly one run, got ${rows.length}`);
  return rows[0];
};

test("a due job starts on the agent and records a running run", async () => {
  await seedCronJob(db, { id: "cron_1", command: "php artisan schedule:run" });
  await fireDueJobs([MINUTE]);

  const run = await oneRun("cron_1");
  assert.equal(run.status, "running");
  assert.equal(run.trigger, "schedule");
  assert.equal(run.container, "deplo-web");
  assert.equal(run.command, "php artisan schedule:run");
  assert.equal(agent.started.length, 1);
  assert.equal(agent.started[0].command, "php artisan schedule:run");
});

test("a command that ends at once settles inside the launch", async () => {
  __setQuickFinishPolls([5]);
  agent.nextState = {
    found: true,
    running: false,
    exitCode: 0,
    stdout: "Test\n",
  };
  await seedCronJob(db, { id: "cron_1", command: 'echo "Test"' });
  await fireDueJobs([MINUTE]);

  const run = await oneRun("cron_1");
  assert.equal(run.status, "succeeded");
  assert.equal(run.stdout, "Test\n");
  assert.equal(run.exitCode, 0);
  const [job] = await db
    .select()
    .from(cronJobsTable)
    .where(eq(cronJobsTable.id, "cron_1"));
  assert.equal(job.lastStatus, "succeeded", "and the job row is current too");
});

test("a command still going when the ladder runs out is left to the reaper", async () => {
  __setQuickFinishPolls([5, 5]);
  await seedCronJob(db, { id: "cron_1" });
  await fireDueJobs([MINUTE]);

  const run = await oneRun("cron_1");
  assert.equal(run.status, "running");
  assert.equal(
    run.agentJobId,
    "agentjob_1",
    "still attached, for the next tick",
  );
});

test("the same minute cannot fire twice, however many instances try", async () => {
  await seedCronJob(db, { id: "cron_1" });
  await fireDueJobs([MINUTE]);
  await fireDueJobs([MINUTE]);
  await oneRun("cron_1");
  assert.equal(agent.started.length, 1);
});

test("a replay window fires once, on its last matching minute", async () => {
  await seedCronJob(db, { id: "cron_1" });
  const window = [0, 1, 2, 3, 4].map(
    (i) => new Date(MINUTE.getTime() + i * 60_000),
  );
  await fireDueJobs(window);

  const run = await oneRun("cron_1");
  assert.equal(run.scheduledFor, window[4].toISOString());
});

test("the master switch stops the schedule and keeps the jobs", async () => {
  await seedCronJob(db, { id: "cron_1" });
  await db
    .update(cronJobsTable)
    .set({ enabled: true })
    .where(eq(cronJobsTable.id, "cron_1"));
  await db.execute("update apps set cron_enabled = false");

  await fireDueJobs([MINUTE]);
  assert.equal((await runsOf(db, "cron_1")).length, 0);
  const jobs = await db.select().from(cronJobsTable);
  assert.equal(jobs.length, 1);
});

test("a disabled job does not fire", async () => {
  await seedCronJob(db, { id: "cron_1", enabled: false });
  await fireDueJobs([MINUTE]);
  assert.equal((await runsOf(db, "cron_1")).length, 0);
});

test("the schedule is read in the job's timezone", async () => {
  await seedCronJob(db, {
    id: "cron_1",
    schedule: "0 3 * * *",
    timezone: "Europe/Rome",
  });
  await fireDueJobs([MINUTE]);
  await oneRun("cron_1");

  await pg.exec(TRUNCATE_CRONS);
  await seedCronJob(db, {
    id: "cron_2",
    schedule: "0 3 * * *",
    timezone: "UTC",
  });
  await fireDueJobs([MINUTE]);
  assert.equal(
    (await runsOf(db, "cron_2")).length,
    0,
    "01:00Z is not 03:00 UTC",
  );
});

test("overlap=skip records a skipped run instead of a second execution", async () => {
  await seedCronJob(db, { id: "cron_1", overlap: "skip" });
  await fireDueJobs([MINUTE]);
  await fireDueJobs([new Date(MINUTE.getTime() + 60_000)]);

  const runs = await runsOf(db, "cron_1");
  assert.equal(runs.length, 2);
  assert.equal(runs[0].status, "running");
  assert.equal(runs[1].status, "skipped");
  assert.match(runs[1].error ?? "", /still in progress/);
  assert.equal(agent.started.length, 1);
});

test("overlap=allow runs them side by side", async () => {
  await seedCronJob(db, { id: "cron_1", overlap: "allow" });
  await fireDueJobs([MINUTE]);
  await fireDueJobs([new Date(MINUTE.getTime() + 60_000)]);

  const runs = await runsOf(db, "cron_1");
  assert.equal(runs.filter((r) => r.status === "running").length, 2);
  assert.equal(agent.started.length, 2);
});

test("a stopped container is skipped, not failed", async () => {
  agent.instances = [
    { name: "deplo-web", service: "web", image: "img", running: false },
  ];
  await seedCronJob(db, { id: "cron_1" });
  await fireDueJobs([MINUTE]);

  const run = await oneRun("cron_1");
  assert.equal(run.status, "skipped");
  assert.match(run.error ?? "", /not running/);
  assert.equal(agent.started.length, 0);
});

test("a named service that is not up is skipped by name", async () => {
  agent.instances = [
    { name: "deplo-web", service: "web", image: "img", running: true },
  ];
  await seedCronJob(db, { id: "cron_1", service: "worker" });
  await fireDueJobs([MINUTE]);

  const run = await oneRun("cron_1");
  assert.equal(run.status, "skipped");
  assert.match(run.error ?? "", /"worker"/);
});

test("the app's own service is preferred over a healthy sidecar", async () => {
  agent.instances = [
    {
      name: "deplo-web-postgres-1",
      service: "postgres",
      image: "pg",
      running: true,
    },
    { name: "deplo-web-web-1", service: "web", image: "img", running: true },
  ];
  await seedCronJob(db, { id: "cron_1" });
  await fireDueJobs([MINUTE]);
  assert.equal(agent.started[0].container, "deplo-web-web-1");
});

test("a clean exit settles as succeeded with its output", async () => {
  await seedCronJob(db, { id: "cron_1" });
  await fireDueJobs([MINUTE]);
  agent.settleAll({ exitCode: 0, stdout: "done\n" });
  await reapInFlightRuns(new Date(MINUTE.getTime() + 60_000));

  const run = await oneRun("cron_1");
  assert.equal(run.status, "succeeded");
  assert.equal(run.exitCode, 0);
  assert.equal(run.stdout, "done\n");
  assert.equal(run.agentJobId, null);
  assert.ok(run.finishedAt);

  const job = (
    await db.select().from(cronJobsTable).where(eq(cronJobsTable.id, "cron_1"))
  )[0];
  assert.equal(job.lastStatus, "succeeded");
  assert.ok(
    job.lastSuccessAt,
    "a success stamps lastSuccessAt for the job row",
  );
});

test("a healthy poll writes nothing at all", async () => {
  await seedCronJob(db, { id: "cron_1" });
  await fireDueJobs([MINUTE]);
  const before = await oneRun("cron_1");
  await reapInFlightRuns(new Date(MINUTE.getTime() + 60_000));
  const after = await oneRun("cron_1");
  assert.deepEqual(
    after,
    before,
    "polling a running job must not touch the row",
  );
});

test("a non-zero exit fails when there are no retries left", async () => {
  await seedCronJob(db, { id: "cron_1", maxAttempts: 1 });
  await fireDueJobs([MINUTE]);
  agent.settleAll({ exitCode: 1, stderr: "boom" });
  await reapInFlightRuns(new Date(MINUTE.getTime() + 60_000));

  const run = await oneRun("cron_1");
  assert.equal(run.status, "failed");
  assert.equal(run.exitCode, 1);
  assert.equal(run.stderr, "boom");
});

test("a retry stays in the SAME row and relaunches after the backoff", async () => {
  await seedCronJob(db, { id: "cron_1", maxAttempts: 2 });
  await fireDueJobs([MINUTE]);
  agent.settleAll({ exitCode: 1, stderr: "first" });

  const t1 = new Date(MINUTE.getTime() + 60_000);
  await reapInFlightRuns(t1);

  let run = await oneRun("cron_1");
  assert.equal(run.status, "running", "a retry never writes a terminal status");
  assert.equal(run.attempt, 1);
  assert.equal(run.agentJobId, null);
  assert.ok(run.nextAttemptAt, "and it records when to try again");

  await reapInFlightRuns(new Date(t1.getTime() + 1_000));
  assert.equal(agent.started.length, 1);

  agent.nextState = { found: true, running: true };
  await reapInFlightRuns(new Date(t1.getTime() + RETRY_BACKOFF_MS + 1_000));
  assert.equal(agent.started.length, 2);
  run = await oneRun("cron_1");
  assert.equal(run.status, "running");
  assert.equal(run.agentJobId, "agentjob_2");

  agent.settleAll({ exitCode: 2, stderr: "second" });
  await reapInFlightRuns(new Date(t1.getTime() + RETRY_BACKOFF_MS + 120_000));
  run = await oneRun("cron_1");
  assert.equal(run.status, "failed");
  assert.equal(
    run.attempt,
    1,
    "one row, and it says which attempt produced this",
  );
  assert.equal(run.stderr, "second", "the stored output is the LAST attempt's");
});

for (const [what, stop] of [
  [
    "its job is turned off",
    () => db.update(cronJobsTable).set({ enabled: false }),
  ],
  [
    "the App's cron jobs are switched off",
    () => db.update(appsTable).set({ cronEnabled: false }),
  ],
  [
    "its team is suspended",
    () => db.update(teamsTable).set({ suspendedAt: MINUTE.toISOString() }),
  ],
] as const)
  test(`a retry still waiting when ${what} never launches`, async () => {
    await seedCronJob(db, { id: "cron_1", maxAttempts: 2 });
    await fireDueJobs([MINUTE]);
    agent.settleAll({ exitCode: 1, stderr: "first" });
    const t1 = new Date(MINUTE.getTime() + 60_000);
    await reapInFlightRuns(t1);
    await stop();
    await reapInFlightRuns(new Date(t1.getTime() + RETRY_BACKOFF_MS + 1_000));
    assert.equal(agent.started.length, 1);
    const run = await oneRun("cron_1");
    assert.equal(run.status, "failed");
    assert.match(run.error ?? "", /not tried again/);
    assert.equal(run.stderr, "first");
  });

test("an agent that lost the job records `lost`, never `failed`", async () => {
  await seedCronJob(db, { id: "cron_1", maxAttempts: 3 });
  await fireDueJobs([MINUTE]);
  agent.jobs.clear();
  await reapInFlightRuns(new Date(MINUTE.getTime() + 60_000));

  const run = await oneRun("cron_1");
  assert.equal(run.status, "lost");
  assert.match(run.error ?? "", /agent restarted/);
  assert.equal(agent.started.length, 1, "`lost` never retries");
});

test("an unreachable agent leaves the run alone until its own deadline", async () => {
  await seedCronJob(db, { id: "cron_1", timeoutSeconds: 300 });
  await fireDueJobs([MINUTE]);
  agent.connectError = new AgentUnreachableError("host down");

  await reapInFlightRuns(new Date(MINUTE.getTime() + 60_000));
  assert.equal((await oneRun("cron_1")).status, "running");

  await reapInFlightRuns(new Date(MINUTE.getTime() + (300 + 120 + 60) * 1000));
  const run = await oneRun("cron_1");
  assert.equal(run.status, "lost");
  assert.match(run.error ?? "", /host down/);
});

test("a run past its deadline is killed and timed out", async () => {
  await seedCronJob(db, { id: "cron_1", timeoutSeconds: 60 });
  await fireDueJobs([MINUTE]);
  await reapInFlightRuns(new Date(MINUTE.getTime() + (60 + 120 + 60) * 1000));

  const run = await oneRun("cron_1");
  assert.equal(run.status, "timedout");
  assert.deepEqual(agent.killed, ["agentjob_1"]);
});

test("history is pruned to the job's retention", async () => {
  await seedCronJob(db, { id: "cron_1", keepRuns: 10, overlap: "allow" });
  for (let i = 0; i < 14; i++) {
    await fireDueJobs([new Date(MINUTE.getTime() + i * 60_000)]);
    agent.settleAll({ exitCode: 0 });
    await reapInFlightRuns(new Date(MINUTE.getTime() + i * 60_000 + 30_000));
  }
  const runs = await runsOf(db, "cron_1");
  assert.equal(runs.length, 10);
  assert.ok(runs.every((r) => r.status === "succeeded"));
});

test("a run still going outlives the retention", async () => {
  await seedCronJob(db, { id: "cron_1", keepRuns: 1, overlap: "allow" });
  for (let i = 0; i < 4; i++)
    await fireDueJobs([new Date(MINUTE.getTime() + i * 60_000)]);
  for (const id of ["agentjob_2", "agentjob_3", "agentjob_4"])
    agent.jobs.set(id, { found: true, running: false, exitCode: 0 });
  await reapInFlightRuns(new Date(MINUTE.getTime() + 4 * 60_000));
  assert.deepEqual(
    (await runsOf(db, "cron_1")).map((r) => r.status),
    ["running", "succeeded"],
  );
});

test("a bad timezone stops that job only", async () => {
  await seedCronJob(db, { id: "cron_ok" });
  await seedCronJob(db, { id: "cron_bad", name: "bad" });
  await db
    .update(cronJobsTable)
    .set({ timezone: "Mars/Olympus" })
    .where(eq(cronJobsTable.id, "cron_bad"));

  await fireDueJobs([MINUTE]);
  assert.equal((await runsOf(db, "cron_ok")).length, 1);
  assert.equal((await runsOf(db, "cron_bad")).length, 0);
});

test("a too-old agent fails the attempt with an actionable message", async () => {
  const { AgentCronUnsupportedError } =
    await import("../infra/agent-client/errors");
  agent.connectError = new AgentCronUnsupportedError("servers.agent.old.cron");
  await seedCronJob(db, { id: "cron_1" });
  await fireDueJobs([MINUTE]);

  const run = await oneRun("cron_1");
  assert.equal(run.status, "failed");
  assert.match(run.error ?? "", /too old/);
});

test("every agent connection is closed", async () => {
  await seedCronJob(db, { id: "cron_1" });
  await fireDueJobs([MINUTE]);
  await reapInFlightRuns(new Date(MINUTE.getTime() + 60_000));
  assert.equal(agent.closed, 2, "one per phase, and neither leaks");
});

test("the jobs due on one server share one connection", async () => {
  await seedCronJob(db, { id: "cron_1" });
  await seedCronJob(db, { id: "cron_2" });
  await fireDueJobs([MINUTE]);
  assert.equal(agent.started.length, 2);
  assert.equal(agent.closed, 1);
});

test("a server slow to answer holds only its own jobs", async () => {
  await seedServer(db, "srv_slow");
  await seedApp(db, { id: "prj_slow", slug: "slow", serverId: "srv_slow" });
  await enableCrons(db, "app", "prj_slow");
  await seedCronJob(db, { id: "cron_0", appId: "prj_slow" });
  await seedCronJob(db, { id: "cron_1" });
  let answer = () => {};
  const slow = new Promise<void>((resolve) => (answer = resolve));
  __setCronConnector(async (serverId) => {
    if (serverId === "srv_slow") await slow;
    return agent.connection();
  });

  const firing = fireDueJobs([MINUTE]);
  for (let i = 0; i < 400 && agent.started.length === 0; i++)
    await new Promise((resolve) => setTimeout(resolve, 5));
  const beforeItAnswered = agent.started.length;
  answer();
  await firing;
  assert.equal(beforeItAnswered, 1, "the other server's job did not wait");
  assert.equal(agent.started.length, 2);
});

test("the reaper heartbeat can stop a drain mid-flight", async () => {
  await seedCronJob(db, { id: "cron_1" });
  assert.equal(await fireDueJobs([MINUTE], async () => false), false);
  assert.equal((await runsOf(db, "cron_1")).length, 0);
});

test("a manual run is tagged as manual and starts on the agent", async () => {
  const { loadSchedulableJob } = await import("./runner/targets");
  const { runJobNow } = await import("./runner/fire");
  await seedCronJob(db, { id: "cron_1" });

  const schedulable = await loadSchedulableJob("cron_1");
  assert.ok(schedulable);
  await runJobNow(schedulable, "Ada");

  const run = await oneRun("cron_1");
  assert.equal(run.status, "running");
  assert.equal(run.trigger, "manual");
  assert.equal(run.actor, "Ada");
  assert.equal(agent.started.length, 1);
});

test("a manual run honours overlap=skip instead of starting a second copy", async () => {
  const { loadSchedulableJob } = await import("./runner/targets");
  const { runJobNow } = await import("./runner/fire");
  await seedCronJob(db, { id: "cron_1", overlap: "skip" });
  await fireDueJobs([MINUTE]);

  const schedulable = await loadSchedulableJob("cron_1");
  assert.ok(schedulable);
  await runJobNow(schedulable, "Ada");

  const runs = await runsOf(db, "cron_1");
  assert.equal(runs.length, 2);
  const manual = runs.find((r) => r.trigger === "manual")!;
  assert.equal(manual.status, "skipped");
  assert.match(manual.error ?? "", /still in progress/);
  assert.equal(agent.started.length, 1, "and nothing new went to the agent");
});

test("a manual run under overlap=allow starts alongside the running one", async () => {
  const { loadSchedulableJob } = await import("./runner/targets");
  const { runJobNow } = await import("./runner/fire");
  await seedCronJob(db, { id: "cron_1", overlap: "allow" });
  await fireDueJobs([MINUTE]);

  const schedulable = await loadSchedulableJob("cron_1");
  assert.ok(schedulable);
  await runJobNow(schedulable, "Ada");

  const runs = await runsOf(db, "cron_1");
  assert.equal(runs.filter((r) => r.status === "running").length, 2);
  assert.equal(agent.started.length, 2);
});

test("a manual run whose server cannot be reached settles, and never fires later", async () => {
  const { loadSchedulableJob } = await import("./runner/targets");
  const { runJobNow } = await import("./runner/fire");
  await seedCronJob(db, { id: "cron_1" });
  const schedulable = await loadSchedulableJob("cron_1");
  assert.ok(schedulable);
  agent.connectError = new AgentUnreachableError("host down");

  await assert.rejects(() => runJobNow(schedulable, "Ada"), /host down/);

  const run = await oneRun("cron_1");
  assert.equal(run.status, "failed");
  assert.match(run.error ?? "", /host down/);

  agent.connectError = null;
  await reapInFlightRuns(new Date(MINUTE.getTime() + 60_000));
  assert.equal(
    agent.started.length,
    0,
    "and no command appears out of nowhere",
  );
});

test("a claim the control plane never launched is skipped, not run late", async () => {
  await seedCronJob(db, { id: "cron_1" });
  await fireDueJobs([MINUTE]);
  await db
    .update(cronRunsTable)
    .set({ agentJobId: null })
    .where(eq(cronRunsTable.jobId, "cron_1"));
  agent.started.length = 0;

  await reapInFlightRuns(new Date(MINUTE.getTime() + 30_000));
  assert.equal(agent.started.length, 0, "a fresh claim is its launcher's");
  assert.equal((await oneRun("cron_1")).status, "running");

  await reapInFlightRuns(new Date(MINUTE.getTime() + STALE_CLAIM_MS + 30_000));

  const run = await oneRun("cron_1");
  assert.equal(run.status, "skipped");
  assert.match(run.error ?? "", /stopped before this run could start/i);
  assert.equal(agent.started.length, 0, "no late launch");
});

test("a reap between claim and launch does not start the run twice", async () => {
  const { claimRun } = await import("./runner/fire");
  const { startAttempt } = await import("./runner/attempt");
  const { loadSchedulableJob } = await import("./runner/targets");
  await seedCronJob(db, { id: "cron_1" });
  const schedulable = await loadSchedulableJob("cron_1");
  assert.ok(schedulable);
  const r = await claimRun(
    schedulable,
    MINUTE,
    { trigger: "schedule", actor: "Scheduler" },
    MINUTE,
  );
  assert.ok(r);

  await reapInFlightRuns(new Date(MINUTE.getTime() + 1_000));
  await startAttempt(await agent.connector(), r, MINUTE);

  assert.equal(agent.started.length, 1);
});

test("cancelling settles the row even when the agent cannot be reached", async () => {
  const { cancelRun } = await import("./runner/fire");
  const { loadInFlightRun } = await import("./runner/targets");
  await seedCronJob(db, { id: "cron_1" });
  await fireDueJobs([MINUTE]);
  const run = await oneRun("cron_1");

  const inflight = await loadInFlightRun(run.id);
  assert.ok(inflight);
  agent.connectError = new AgentUnreachableError("host down");
  shouldFire("cron_job_failed", "cron:cron_1", "ok");
  await cancelRun(inflight, "Ada");

  const after = (
    await db.select().from(cronRunsTable).where(eq(cronRunsTable.id, run.id))
  )[0];
  assert.equal(after.status, "failed");
  assert.match(
    after.error ?? "",
    /Stopped by Ada, but its server did not answer/,
  );
  assert.ok(
    shouldFire("cron_job_failed", "cron:cron_1", "failed"),
    "a stop by hand raises no failure alert, so the next real one still fires",
  );
});

test("output the agent already trimmed is not trimmed again", () => {
  const body = "x".repeat(CRON_OUTPUT_TAIL_BYTES - 1) + "\n";
  const fromAgent = `[deplo] earlier output trimmed - showing the last 16 KiB\n${body}`;
  assert.equal(tailOutput(fromAgent), fromAgent);
  const raw = "y".repeat(CRON_OUTPUT_TAIL_BYTES + 10);
  assert.equal(
    tailOutput(raw),
    `[deplo] earlier output trimmed\n${"y".repeat(CRON_OUTPUT_TAIL_BYTES)}`,
  );
});

test("a retry gets the job's whole timeout, not what the first attempt left", async () => {
  await seedCronJob(db, { id: "cron_1", timeoutSeconds: 120, maxAttempts: 2 });
  await fireDueJobs([MINUTE]);
  const at = (s: number) => new Date(MINUTE.getTime() + s * 1000);

  agent.settleAll({ exitCode: 1, stderr: "first" });
  await reapInFlightRuns(at(105));
  let run = await oneRun("cron_1");
  assert.equal(run.attempt, 1);

  agent.nextState = { found: true, running: true };
  await reapInFlightRuns(at(170));
  assert.equal(agent.started.length, 2, "the second attempt is out");

  await reapInFlightRuns(at(250));
  run = await oneRun("cron_1");
  assert.equal(run.status, "running");
  assert.deepEqual(agent.killed, [], "nothing was killed early");

  await reapInFlightRuns(at(2 * (120 + 120) + 60 + 5));
  run = await oneRun("cron_1");
  assert.equal(run.status, "timedout");
  assert.equal(agent.killed.length, 1);
});

// PostgreSQL text cannot hold a NUL: `find -print0` left its run "running" until the agent forgot it.
test("a command that prints NUL bytes still settles", async () => {
  await seedCronJob(db, { id: "cron_1" });
  await fireDueJobs([MINUTE]);
  agent.settleAll({ exitCode: 0, stdout: "a\0b\0", stderr: "\0" });
  await reapInFlightRuns(new Date(MINUTE.getTime() + 5_000));
  const run = await oneRun("cron_1");
  assert.equal(run.status, "succeeded");
  assert.equal(run.stdout, "ab");
});

test("a run stopped while its command was being launched does not leave it running", async () => {
  const { cancelRun } = await import("./runner/fire");
  const { loadInFlightRun } = await import("./runner/targets");
  await seedCronJob(db, { id: "cron_1" });
  const plain = agent.connection();
  __setCronConnector(async () => {
    const conn = Object.create(plain) as typeof plain;
    conn.startJob = async (req) => {
      const run = await oneRun("cron_1");
      await cancelRun((await loadInFlightRun(run.id))!, "Ada");
      return plain.startJob(req);
    };
    return conn;
  });
  await fireDueJobs([MINUTE]);
  assert.equal((await oneRun("cron_1")).status, "failed");
  assert.deepEqual(agent.killed, ["agentjob_1"]);
});

test("a start whose answer is lost is followed, never started twice", async () => {
  const { AgentUnreachableError } =
    await import("../infra/agent-client/errors");
  await seedCronJob(db, { id: "cron_1", maxAttempts: 3 });
  const at = (s: number) => new Date(MINUTE.getTime() + s * 1000);
  agent.loseStartAnswer = new AgentUnreachableError("the link dropped", 14);
  await fireDueJobs([MINUTE]);
  let run = await oneRun("cron_1");
  assert.equal(run.status, "running");
  assert.match(run.agentJobId!, /^[0-9a-f]{24}$/);

  await reapInFlightRuns(at(70));
  assert.equal(agent.started.length, 1);
  agent.settleAll({ exitCode: 0, stdout: "charged" });
  await reapInFlightRuns(at(130));
  run = await oneRun("cron_1");
  assert.equal(run.status, "succeeded");
  assert.equal(run.stdout, "charged");
  assert.equal(run.error, null);
  assert.equal(agent.started.length, 1);
});

test("a lost start the agent knows nothing of ends as lost, and says why", async () => {
  const { AgentUnreachableError } =
    await import("../infra/agent-client/errors");
  await seedCronJob(db, { id: "cron_1", maxAttempts: 3 });
  agent.loseStartAnswer = new AgentUnreachableError("the link dropped", 14);
  await fireDueJobs([MINUTE]);
  agent.jobs.clear();
  await reapInFlightRuns(new Date(MINUTE.getTime() + 70_000));
  const run = await oneRun("cron_1");
  assert.equal(run.status, "lost");
  assert.match(run.error!, /the link dropped.*may have run/);
  assert.equal(agent.started.length, 1);
});
