import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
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
import {
  runCronSchedulerTick,
  shouldFire,
  __stopCronScheduler,
} from "./scheduler";
import * as lease from "../scheduler/lease";
import { deploMoves } from "../db/schema/control-plane/deplo-move";
import { invalidateFrozen } from "../data/deplo-move/freeze";
import {
  invalidateSchedulesPaused,
  resumeMoveSchedules,
} from "../data/deplo-move/schedules";
import { runCronJobNow } from "../data/crons/runs";
import { runWithIdentity } from "../auth/request-context";

let db: TestDb;
let pg: PGlite;
let agent: FakeAgent;

const T0 = new Date("2026-07-15T01:00:00.000Z");
const at = (ms: number) => new Date(T0.getTime() + ms);

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetCronConnector();
  await __stopCronScheduler();
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await __stopCronScheduler();
  lease.__resetLocalLeases();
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
});

test("shouldFire lets one tick per wall-clock minute through", () => {
  assert.equal(shouldFire(T0, null), true, "the first tick always fires");
  assert.equal(shouldFire(at(5_000), T0), false, "the ticks underneath do not");
  assert.equal(shouldFire(at(59_999), T0), false);
  assert.equal(shouldFire(at(60_000), T0), true, "the next minute does");
  assert.equal(shouldFire(at(-60_000), T0), true);
});

test("a run settles within one tick, not one minute", async () => {
  await seedCronJob(db, { id: "cron_1" });
  await runCronSchedulerTick(T0);
  assert.equal((await runsOf(db, "cron_1"))[0].status, "running");

  agent.settleAll({ exitCode: 0, stdout: "done\n" });
  await runCronSchedulerTick(at(5_000));

  const runs = await runsOf(db, "cron_1");
  assert.equal(runs.length, 1, "and reaping did not fire a second time");
  assert.equal(runs[0].status, "succeeded");
  assert.equal(runs[0].stdout, "done\n");
});

test("the ticks inside a minute never fire again", async () => {
  await seedCronJob(db, { id: "cron_1", overlap: "allow" });
  for (let i = 0; i < 12; i++) await runCronSchedulerTick(at(i * 5_000));
  assert.equal((await runsOf(db, "cron_1")).length, 1);
  assert.equal(agent.started.length, 1);

  await runCronSchedulerTick(at(60_000));
  assert.equal((await runsOf(db, "cron_1")).length, 2, "the next minute fires");
});

test("a minute stepped over during a long drain is still replayed", async () => {
  await seedCronJob(db, {
    id: "cron_1",
    schedule: "2 1 * * *",
    timezone: "UTC",
  });
  await runCronSchedulerTick(T0);
  assert.equal((await runsOf(db, "cron_1")).length, 0);

  await runCronSchedulerTick(at(3 * 60_000));
  const runs = await runsOf(db, "cron_1");
  assert.equal(runs.length, 1);
  assert.equal(runs[0].scheduledFor, at(2 * 60_000).toISOString());
});

test("a minute whose tick failed is replayed by the next one, once", async () => {
  await seedCronJob(db, {
    id: "cron_1",
    schedule: "1 1 * * *",
    timezone: "UTC",
  });
  await runCronSchedulerTick(T0);
  await pg.exec("alter table cron_jobs rename to cron_jobs_away");
  await runCronSchedulerTick(at(60_000));
  await pg.exec("alter table cron_jobs_away rename to cron_jobs");
  for (let i = 1; i < 14; i++)
    await runCronSchedulerTick(at(60_000 + i * 5_000));
  assert.equal((await runsOf(db, "cron_1")).length, 1);
});

test("a minute whose lease could not be read is replayed", async () => {
  await seedCronJob(db, {
    id: "cron_1",
    schedule: "1 1 * * *",
    timezone: "UTC",
  });
  await runCronSchedulerTick(T0);
  lease.__resetLocalLeases();
  await lease.acquireLease(lease.CRON_SCHEDULER_LEASE, "other", at(60_000));
  await runCronSchedulerTick(at(60_000));
  lease.__resetLocalLeases();
  await runCronSchedulerTick(at(65_000));
  assert.equal((await runsOf(db, "cron_1")).length, 1);
});

test("a minute whose lease dropped mid-tick is replayed", async () => {
  await seedCronJob(db, { id: "cron_0" });
  await runCronSchedulerTick(T0);
  await seedCronJob(db, {
    id: "cron_1",
    schedule: "1 1 * * *",
    timezone: "UTC",
  });
  // The reap of cron_0 connects first, so the lease goes between it and the fire phase.
  __setCronConnector(async () => {
    lease.__resetLocalLeases();
    await lease.acquireLease(lease.CRON_SCHEDULER_LEASE, "other");
    return agent.connection();
  });
  await runCronSchedulerTick(at(60_000));
  assert.equal((await runsOf(db, "cron_1")).length, 0);

  lease.__resetLocalLeases();
  __setCronConnector(agent.connector);
  await runCronSchedulerTick(at(65_000));
  assert.equal((await runsOf(db, "cron_1")).length, 1);
});

test("a run in flight does not starve the next minute under overlap=skip", async () => {
  await seedCronJob(db, { id: "cron_1", overlap: "skip" });
  await runCronSchedulerTick(T0);
  agent.settleAll({ exitCode: 0 });
  await runCronSchedulerTick(at(5_000));

  agent.nextState = { found: true, running: true };
  await runCronSchedulerTick(at(60_000));
  const runs = await runsOf(db, "cron_1");
  assert.equal(runs.length, 2);
  assert.equal(runs[1].status, "running", "the finished run blocks nothing");
  assert.equal(agent.started.length, 2);
});

test("a Deplo frozen by a move fires nothing until it thaws", async () => {
  await seedCronJob(db, { id: "cron_1" });
  await db.insert(deploMoves).values({
    id: "dmv_1",
    side: "target",
    state: "copying",
    startedBy: "user_1",
    createdAt: T0.toISOString(),
    updatedAt: T0.toISOString(),
  });
  invalidateFrozen();
  try {
    await runCronSchedulerTick(T0);
    assert.equal((await runsOf(db, "cron_1")).length, 0);
    assert.equal(agent.started.length, 0);
  } finally {
    await db.delete(deploMoves);
    invalidateFrozen();
  }
  await runCronSchedulerTick(T0);
  assert.equal((await runsOf(db, "cron_1")).length, 1, "thawed, it fires");
});

test("after a Deplo move, no schedule fires until an admin turns them on", async () => {
  await seedCronJob(db, { id: "cron_1" });
  await db.insert(deploMoves).values({
    id: "dmv_1",
    side: "target",
    state: "deploying",
    schedulesPaused: true,
    startedBy: "user_1",
    createdAt: T0.toISOString(),
    updatedAt: T0.toISOString(),
  });
  invalidateSchedulesPaused();
  const asOwner = <T>(fn: () => Promise<T>) =>
    runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);
  try {
    await runCronSchedulerTick(T0);
    assert.equal((await runsOf(db, "cron_1")).length, 0, "the due one waits");

    const manual = await asOwner(() => runCronJobNow("cron_1"));
    assert.equal(manual.trigger, "manual", "Run now still runs");
    agent.settleAll({ exitCode: 0 });
    await runCronSchedulerTick(at(5_000));
    assert.equal((await runsOf(db, "cron_1"))[0].status, "succeeded");

    await asOwner(() => resumeMoveSchedules());
    await runCronSchedulerTick(at(60_000));
    const runs = await runsOf(db, "cron_1");
    assert.equal(runs.length, 2, "on again, the next minute fires");
    assert.equal(runs[1].trigger, "schedule");
    assert.equal(
      runs[1].scheduledFor,
      at(60_000).toISOString(),
      "the paused minute is not replayed",
    );
  } finally {
    await db.delete(deploMoves);
    invalidateSchedulesPaused();
  }
});
