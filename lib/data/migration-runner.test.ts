import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DEPLO_DATA_DIR = mkdtempSync(join(tmpdir(), "deplo-runner-"));

import { makeTestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import {
  acquireLease,
  LEASE_STALE_MS,
  __resetLocalLeases,
} from "../scheduler/lease";
import {
  releaseMigrationRunnerLease,
  runMigrationTick,
} from "./migration-runner/run-loop";
import { leaseFor } from "./migration-runner/runner-state";
import {
  seedIdentity,
  TEAM_A,
  TEAM_B,
  TRUNCATE_IDENTITY,
  USER_1,
} from "./identity-test-helpers";
import { seedServer } from "./app-graph-test-helpers";

let harness: Awaited<ReturnType<typeof makeTestDb>>;

before(async () => {
  harness = await makeTestDb();
  __setTestDb(harness.db);
});

after(async () => {
  __resetTestDb();
  await harness.pg.close();
});

beforeEach(async () => {
  __resetLocalLeases();
  await harness.db.execute("delete from projects;");
  await harness.db.execute("delete from migration_runs;");
  await harness.db.execute(TRUNCATE_IDENTITY);
  await seedIdentity(harness.db);
});

async function seedRun(id: string): Promise<string> {
  await harness.db.execute(
    `insert into teams (id, name, slug, plan, created_at)
     values ('team_r', 'Runner', 'runner', 'free', now())
     on conflict (id) do nothing;`,
  );
  await harness.db.execute(
    `insert into migration_runs
       (id, team_id, source_url, actor, status, created, skipped, failed, manual,
        started_at, api_key_enc, total_steps, done_steps, phase)
     values ('${id}', 'team_r', 'https://dokploy.example', 'tester', 'running', 0, 0, 0, 0,
             now(), 'enc', 1, 0, 'config');`,
  );
  return id;
}

async function statusOf(id: string): Promise<string> {
  const r = await harness.db.execute(
    `select status from migration_runs where id = '${id}'`,
  );
  return String((r.rows[0] as { status: string }).status);
}

test("a run whose starting token no longer works stops instead of acting as its owner", async () => {
  const id = await seedRun("dimp_token");
  await harness.db.execute(
    `update migration_runs set actor_user_id = '${USER_1}', actor_token_id = 'tok_gone' where id = '${id}';`,
  );

  await runMigrationTick();

  assert.equal(await statusOf(id), "failed");
  const r = await harness.db.execute(
    `select error from migration_runs where id = '${id}'`,
  );
  assert.match(String((r.rows[0] as { error: string }).error), /API token/);
});

test("a run that fails hands its services back", async () => {
  const id = await seedRun("dimp_frozen");
  await harness.db.execute(
    `update migration_runs set phase = 'data' where id = '${id}';`,
  );
  await harness.db.execute(
    `insert into projects (id, team_id, name, slug, migration_run_id, created_at, updated_at)
     values ('prc_frozen', 'team_r', 'Frozen', 'frozen', '${id}', now(), now());`,
  );

  await runMigrationTick();

  assert.equal(await statusOf(id), "failed");
  const r = await harness.db.execute(
    `select migration_run_id from projects where id = 'prc_frozen'`,
  );
  assert.equal(
    (r.rows[0] as { migration_run_id: string | null }).migration_run_id,
    null,
    "a finished run holds nothing, however it finished",
  );
});

test("a run somebody else is driving does not stop the next one", async () => {
  const held = await seedRun("dimp_held");
  const fresh = await seedRun("dimp_fresh");
  assert.equal(await acquireLease(leaseFor(held), "another-instance"), true);

  await runMigrationTick();

  assert.equal(
    await statusOf(held),
    "running",
    "a run another process holds must be left exactly where it is",
  );
  assert.notEqual(
    await statusOf(fresh),
    "running",
    "and it must not keep the tick from driving a DIFFERENT run - which is what one lease for the whole instance did",
  );
});

test("a run the tick finished leaves no lease behind", async () => {
  const id = await seedRun("dimp_done");
  await runMigrationTick();
  assert.equal(
    await acquireLease(leaseFor(id), "another-instance"),
    true,
    "a restart must hand a migration over on the next tick, not in two hours",
  );
  await releaseMigrationRunnerLease();
});

test("a runner that died is taken over in 90s, not in the schedulers' two hours", async () => {
  const id = await seedRun("dimp_dead");
  assert.equal(await acquireLease(leaseFor(id), "dead-instance"), true);
  const ninetySeconds = new Date(Date.now() + 91_000);
  assert.equal(
    await acquireLease(leaseFor(id), "successor", ninetySeconds, 90_000),
    true,
  );
  assert.ok(
    LEASE_STALE_MS > 90_000,
    "the point of the shorter window is that it is shorter than the default",
  );
});

test("overlapping ticks settle a run once and leave no lease behind", async () => {
  const id = await seedRun("dimp_race");

  await Promise.all([
    runMigrationTick(),
    runMigrationTick(),
    runMigrationTick(),
  ]);

  assert.notEqual(await statusOf(id), "running", "it has to have been driven");
  assert.equal(
    await acquireLease(leaseFor(id), "another-instance"),
    true,
    "and every claim on it handed back, however many passes touched it",
  );
});

async function seedQueued(
  id: string,
  session: string,
  opts: { actor?: string | null } = {},
): Promise<string> {
  const actor =
    opts.actor === undefined
      ? `'${USER_1}'`
      : opts.actor
        ? `'${opts.actor}'`
        : "null";
  await harness.db.execute(
    `insert into migration_runs
       (id, team_id, source_url, actor, status, created, skipped, failed, manual,
        started_at, api_key_enc, total_steps, done_steps, phase, session_id,
        actor_user_id)
     values ('${id}', '${TEAM_A}', 'https://dokploy.example', 'tester', 'queued', 0, 0, 0, 0,
             now(), 'enc', 1, 0, 'config', '${session}', ${actor});`,
  );
  return id;
}

async function seedLanded(id: string, status: string): Promise<string> {
  await harness.db.execute(
    `insert into migration_runs
       (id, team_id, source_url, actor, status, created, skipped, failed, manual,
        started_at, finished_at, total_steps, done_steps, phase, keep_sources,
        session_id, actor_user_id)
     values ('${id}', '${TEAM_A}', 'https://dokploy.example', 'tester', '${status}', 1, 0, 0, 0,
             now(), now(), 1, 1, 'done', true, '${id}', '${USER_1}');`,
  );
  return id;
}

test("the team behind a landed one starts on the next tick", async () => {
  const first = await seedLanded("dimp_one", "done");
  const next = await seedQueued("dimp_two", first);
  assert.equal(await acquireLease(leaseFor(next), "another-instance"), true);

  await runMigrationTick();

  assert.equal(await statusOf(next), "running");
});

test("a team that did not land takes the rest of the walk with it", async () => {
  const first = await seedLanded("dimp_bad", "failed");
  const next = await seedQueued("dimp_after", first);

  await runMigrationTick();

  assert.equal(await statusOf(next), "stopped");
  const r = await harness.db.execute(
    `select error from migration_runs where id = '${next}'`,
  );
  assert.match(
    String((r.rows[0] as { error: string }).error),
    /did not finish/,
  );
});

test("a queued team whose starter is gone is cancelled, not run headless", async () => {
  const first = await seedLanded("dimp_orphan", "done");
  const next = await seedQueued("dimp_orphaned", first, { actor: null });

  await runMigrationTick();

  assert.equal(await statusOf(next), "stopped");
});

test("only the first team of a walk starts, never both at once", async () => {
  const first = await seedLanded("dimp_head", "done");
  const second = await seedQueued("dimp_mid", first);
  const third = await seedQueued("dimp_tail", first);
  assert.equal(await acquireLease(leaseFor(second), "another-instance"), true);

  await runMigrationTick();

  assert.equal(await statusOf(second), "running");
  assert.equal(await statusOf(third), "queued");
});

test("a team whose machines can never be handed over stops instead of waiting forever", async () => {
  await harness.db.execute(
    `insert into migration_runs
       (id, team_id, source_url, actor, status, created, skipped, failed, manual,
        started_at, finished_at, total_steps, done_steps, phase, keep_sources,
        session_id, actor_user_id)
     values ('dimp_b', '${TEAM_B}', 'https://dokploy.example', 'tester', 'done', 1, 0, 0, 0,
             now(), now(), 1, 1, 'done', true, 'dimp_b', '${USER_1}');`,
  );
  const next = await seedQueued("dimp_a", "dimp_b");
  await seedServer(harness.db, "srv_handover");
  await harness.db.execute(
    "update servers set import_only = true where id = 'srv_handover'",
  );
  await harness.db.execute(
    `insert into server_teams (server_id, team_id) values ('srv_handover', '${TEAM_B}')`,
  );
  await harness.db.execute(
    `update users set is_instance_admin = false where id = '${USER_1}'`,
  );
  try {
    for (let i = 1; i < 5; i++) await runMigrationTick();
    assert.equal(await statusOf(next), "queued", "a few refusals are retried");
    await runMigrationTick();
    assert.equal(await statusOf(next), "stopped");
    const r = await harness.db.execute(
      `select error from migration_runs where id = '${next}'`,
    );
    assert.match(
      String((r.rows[0] as { error: string }).error),
      /could not be handed/,
    );
  } finally {
    await harness.db.execute("delete from servers where id = 'srv_handover'");
  }
});
