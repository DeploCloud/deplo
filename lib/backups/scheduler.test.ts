import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import {
  backupRuns as backupRunsTable,
  backups as backupsTable,
} from "../db/schema/control-plane/backups";
import { teams as teamsTable } from "../db/schema/control-plane/identity";
import { apps as appsTable } from "../db/schema/control-plane/apps";
import { seedIdentity, TEAM_A, USER_1 } from "../data/identity-test-helpers";
import { seedApp, seedServer, SERVER_1 } from "../data/app-graph-test-helpers";
import {
  seedBackup,
  seedDatabase,
  seedRun,
  seedS3,
  TRUNCATE_BACKUPS,
} from "../data/backup-test-helpers";
import { runWithIdentity } from "../auth/request-context";
import { deploMoves } from "../db/schema/control-plane/deplo-move";
import {
  invalidateSchedulesPaused,
  resumeMoveSchedules,
} from "../data/deplo-move/schedules";
import {
  seedInstall,
  seedUpdate,
} from "../data/app-store/app-store-test-helpers";
import { appStoreUpdates } from "../db/schema/control-plane/app-store";
import { runBackup } from "../data/backups/run-now";
import { activities } from "../db/schema/control-plane/activity";
import { __setAgentConnectorForTest } from "../infra/agent-client/connect";
import type { AgentConnection } from "../infra/agent-client/connection";
import {
  BACKUP_CAPABILITY,
  BACKUP_ENCRYPT_S3_CAPABILITY,
} from "../infra/agent-client/hello-capabilities";

let db: TestDb;
let pg: PGlite;
let scheduler: typeof import("./scheduler");
let lease: typeof import("../scheduler/lease");

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  scheduler = await import("./scheduler");
  lease = await import("../scheduler/lease");
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await scheduler.__stopBackupScheduler();
  await pg.exec(`${TRUNCATE_BACKUPS}
    truncate table app_build_method_settings, app_build, apps, servers,
      users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  await seedServer(db);
  await seedDatabase(db, { id: "db_x", name: "x" });
  await seedS3(db, { id: "s3_1" });
  lease.__resetLocalLeases();
});

async function seedDue(
  id: string,
  over: Parameters<typeof seedBackup>[1] | object = {},
) {
  return seedBackup(db, {
    id,
    destinationId: "s3_1",
    databaseId: "db_x",
    schedule: "* * * * *",
    ...(over as object),
  });
}

const runsFor = (backupId: string) =>
  db
    .select()
    .from(backupRunsTable)
    .where(eq(backupRunsTable.backupId, backupId));

const NOW = new Date("2026-06-23T12:00:00Z");

const tick = (now: Date) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, async () => {
    await scheduler.runSchedulerTick(now);
    await scheduler.__backupLanesIdle();
  });

function gatedAgent() {
  const started: string[] = [];
  let open!: () => void;
  const gate = new Promise<void>((r) => (open = r));
  __setAgentConnectorForTest(async (serverId) => {
    const conn = {
      hello: async () => ({
        capabilities: [BACKUP_CAPABILITY, BACKUP_ENCRYPT_S3_CAPABILITY],
      }),
      async *backup() {
        started.push(serverId);
        await gate;
        yield {
          result: { ok: false, error: "boom", sizeBytes: 0, sha256: "" },
        };
      },
      close: () => {},
    };
    return conn as unknown as AgentConnection;
  });
  return { started, open };
}

async function until(cond: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !cond(); i++)
    await new Promise((r) => setTimeout(r, 10));
  assert.ok(cond(), "timed out");
}

test("a due, enabled schedule fires exactly once per tick", async () => {
  await seedDue("bkp_1");

  await tick(NOW);

  const runs = await runsFor("bkp_1");
  assert.equal(runs.length, 1, "one BackupRun recorded for the due schedule");
  assert.equal(runs[0]!.status, "failed");
  assert.equal(runs[0]!.teamId, TEAM_A);
});

test("a tick that fails is caught up by the next one, so a nightly backup is not skipped", async () => {
  await seedDue("bkp_nightly", { schedule: "0 3 * * *" });
  await tick(new Date("2026-06-23T02:59:00Z"));
  await pg.exec("alter table backups rename to backups_away");
  try {
    await assert.rejects(tick(new Date("2026-06-23T03:00:00Z")));
  } finally {
    await pg.exec("alter table backups_away rename to backups");
  }
  await tick(new Date("2026-06-23T03:01:00Z"));
  assert.equal((await runsFor("bkp_nightly")).length, 1);
});

test("a nightly backup whose minute fell in a restart runs once Deplo is back, and only once", async () => {
  await seedDue("bkp_nightly", { schedule: "0 3 * * *" });
  await tick(new Date("2026-06-23T02:59:00Z"));
  await scheduler.__stopBackupScheduler();
  await tick(new Date("2026-06-23T03:02:00Z"));
  assert.equal((await runsFor("bkp_nightly")).length, 1);

  await db
    .update(backupsTable)
    .set({ lastRunAt: "2026-06-23T03:02:00.000Z" })
    .where(eq(backupsTable.id, "bkp_nightly"));
  await scheduler.__stopBackupScheduler();
  await tick(new Date("2026-06-23T03:10:00Z"));
  assert.equal((await runsFor("bkp_nightly")).length, 1);
});

test("a schedule made after its minute does not run at the next restart", async () => {
  await seedDue("bkp_new", {
    schedule: "0 3 * * *",
    createdAt: "2026-06-23T03:05:00.000Z",
  });
  await tick(new Date("2026-06-23T03:10:00Z"));
  assert.equal((await runsFor("bkp_new")).length, 0);
});

test("a minute whose lease could not be read is caught up", async () => {
  await seedDue("bkp_nightly", { schedule: "0 3 * * *" });
  await tick(new Date("2026-06-23T02:59:00Z"));
  lease.__resetLocalLeases();
  await lease.acquireLease(
    lease.BACKUP_SCHEDULER_LEASE,
    "other",
    new Date("2026-06-23T03:00:00Z"),
  );
  await tick(new Date("2026-06-23T03:00:00Z"));
  assert.equal((await runsFor("bkp_nightly")).length, 0);
  lease.__resetLocalLeases();
  await tick(new Date("2026-06-23T03:01:00Z"));
  assert.equal((await runsFor("bkp_nightly")).length, 1);
});

test("a disabled schedule and a non-due schedule do not fire", async () => {
  await seedDue("disabled", { enabled: false });
  await seedDue("notDue", { schedule: "0 3 * * *" });

  await tick(NOW);

  assert.equal((await runsFor("disabled")).length, 0);
  assert.equal((await runsFor("notDue")).length, 0);
});

test("a suspended team's schedule waits for its reactivation", async () => {
  await seedDue("bkp_suspended");
  await db
    .update(teamsTable)
    .set({ suspendedAt: NOW.toISOString() })
    .where(eq(teamsTable.id, TEAM_A));
  await tick(NOW);
  assert.equal((await runsFor("bkp_suspended")).length, 0);
});

test("a suspended App's schedule waits; the team's others run", async () => {
  await seedApp(db, { id: "prj_web", slug: "web" });
  await seedDue("bkp_app", { targetKind: "app", appId: "prj_web" });
  await seedDue("bkp_db");
  await tick(NOW);
  assert.equal((await runsFor("bkp_app")).length, 1, "it runs while active");
  await db
    .update(appsTable)
    .set({ suspendedAt: NOW.toISOString() })
    .where(eq(appsTable.id, "prj_web"));
  await tick(new Date(NOW.getTime() + 60_000));
  assert.equal((await runsFor("bkp_app")).length, 1);
  assert.equal((await runsFor("bkp_db")).length, 2);
});

test("a schedule due while its App is updated waits for the update, and is not missed", async () => {
  await seedApp(db, { id: "prj_web", slug: "web" });
  await seedDue("bkp_app", { targetKind: "app", appId: "prj_web" });
  await seedDue("bkp_db");
  await seedUpdate(db, "prj_web");
  await tick(NOW);
  assert.equal((await runsFor("bkp_app")).length, 0);
  assert.equal((await runsFor("bkp_db")).length, 1);

  // Its data is still to be put back: a backup now would hold the wrong one.
  await seedInstall(db, "prj_web", { createdAt: "2020-01-01T00:00:00.000Z" });
  await db.update(appStoreUpdates).set({
    status: "failed",
    phase: "restoring",
    objectKey: "store-updates/x",
  });
  await tick(new Date(NOW.getTime() + 60_000));
  assert.equal((await runsFor("bkp_app")).length, 0);

  await db.update(appStoreUpdates).set({ status: "undone", phase: null });
  await tick(new Date(NOW.getTime() + 120_000));
  assert.equal((await runsFor("bkp_app")).length, 1);
});

test("dedup: two ticks in the same minute fire a schedule only once", async () => {
  await seedDue("bkp_1");

  await tick(NOW);
  await tick(new Date(NOW.getTime() + 5_000));

  assert.equal(
    (await runsFor("bkp_1")).length,
    1,
    "second same-minute tick is deduped",
  );
});

test("a new minute fires the schedule again", async () => {
  await seedDue("bkp_1");

  await tick(NOW);
  await tick(new Date(NOW.getTime() + 60_000));

  assert.equal(
    (await runsFor("bkp_1")).length,
    2,
    "a distinct minute re-fires",
  );
});

test("the lease prevents a double-run: a tick that can't claim it does nothing", async () => {
  await seedDue("bkp_1");

  const held = await lease.acquireLease(
    lease.BACKUP_SCHEDULER_LEASE,
    "another-instance",
    NOW,
  );
  assert.equal(held, true);

  await tick(NOW);

  assert.equal(
    (await runsFor("bkp_1")).length,
    0,
    "no run fired while the lease is held elsewhere",
  );
});

test("a malformed cron in a schedule never fires and never throws", async () => {
  await seedDue("bkp_1", { schedule: "not a cron" });

  await tick(NOW);

  assert.equal((await runsFor("bkp_1")).length, 0);
});

test("a schedule fires on its own timezone's clock", async () => {
  await seedDue("rome", {
    schedule: "0 3 * * *",
    timezone: "Europe/Rome",
    createdAt: "2026-06-23T02:00:00.000Z",
  });

  await tick(new Date("2026-06-23T03:00:00Z"));
  assert.equal(
    (await runsFor("rome")).length,
    0,
    "03:00 UTC is not 03:00 in Rome",
  );

  await tick(new Date("2026-06-23T01:00:00Z"));
  assert.equal((await runsFor("rome")).length, 1, "fired on Rome's own clock");
});

test("a schedule with an unusable timezone is skipped, not fatal", async () => {
  await seedDue("broken", { timezone: "Mars/Olympus" });
  await seedDue("fine");

  await tick(NOW);

  assert.equal((await runsFor("broken")).length, 0, "the bad row is skipped");
  assert.equal((await runsFor("fine")).length, 1, "the good one still fires");
});

test("a daily schedule fires ONCE across a repeated wall-clock hour", async () => {
  await seedDue("nightly", { schedule: "30 2 * * *", timezone: "Europe/Rome" });

  await tick(new Date("2026-10-25T00:30:00Z"));
  await tick(new Date("2026-10-25T01:30:00Z"));

  assert.equal(
    (await runsFor("nightly")).length,
    1,
    "one nightly backup, not two, across the repeated hour",
  );
});

test("after a Deplo move, no backup schedule fires until an admin turns them on", async () => {
  await seedDue("bkp_1");
  await db.insert(deploMoves).values({
    id: "dmv_1",
    side: "target",
    state: "deploying",
    schedulesPaused: true,
    startedBy: USER_1,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
  });
  invalidateSchedulesPaused();
  const asOwner = <T>(fn: () => Promise<T>) =>
    runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);
  try {
    await tick(NOW);
    assert.equal((await runsFor("bkp_1")).length, 0, "the due one waits");

    await asOwner(() => runBackup("bkp_1")).catch(() => {});
    assert.equal((await runsFor("bkp_1")).length, 1, "Run now still runs");

    await asOwner(() => resumeMoveSchedules());
    await tick(new Date(NOW.getTime() + 60_000));
    assert.equal((await runsFor("bkp_1")).length, 2, "on again, it fires");
  } finally {
    await db.delete(deploMoves);
    invalidateSchedulesPaused();
  }
});

// c49: lab-kit-c's backup missed its 1 s pause on a busy one-core member and simply failed.
test("a scheduled backup that missed its pause is tried once more later in the hour; only a second miss fails", async (t) => {
  let missed = 0;
  let during = async (): Promise<unknown> => undefined;
  __setAgentConnectorForTest(async () => {
    const conn = {
      hello: async () => ({
        capabilities: [BACKUP_CAPABILITY, BACKUP_ENCRYPT_S3_CAPABILITY],
      }),
      async *backup() {
        missed++;
        await during();
        yield {
          result: {
            ok: false,
            error: "its data could not be copied within 1s of pausing it",
            sizeBytes: 0,
            sha256: "",
            heldMs: 1004,
          },
        };
      },
      close: () => {},
    };
    return conn as unknown as AgentConnection;
  });
  t.after(() => __setAgentConnectorForTest());
  await seedDue("bkp_1", { schedule: "0 * * * *" });
  const said = async () =>
    (
      await db
        .select({ message: activities.message })
        .from(activities)
        .orderBy(activities.seq)
    ).map((r) => r.message);
  const at = (min: number) => new Date(NOW.getTime() + min * 60_000);

  await tick(NOW);
  assert.equal(missed, 1);
  assert.match((await said()).at(-1)!, /will be tried again later this hour/);
  await tick(at(10));
  assert.equal(missed, 1, "not yet");
  await tick(at(15));
  assert.equal(missed, 2, "the second try");
  assert.match((await said()).at(-1)!, /^Backup of .* failed a second time: /);
  await tick(at(30));
  assert.equal(missed, 2, "no third try");

  during = () => db.update(backupsTable).set({ enabled: false });
  await tick(at(60));
  assert.equal(missed, 3);
  const [off] = await db.select().from(backupsTable);
  assert.equal(off!.queuedAt, null, "turned off meanwhile, nothing waits");
});

test("backups run side by side across servers, one at a time on each", async (t) => {
  t.after(() => __setAgentConnectorForTest());
  await seedServer(db, "srv_2");
  await seedDatabase(db, { id: "db_y", name: "y" });
  await seedDatabase(db, { id: "db_z", name: "z", serverId: "srv_2" });
  await seedDue("bkp_x");
  await seedDue("bkp_y", { databaseId: "db_y" });
  await seedDue("bkp_z", { databaseId: "db_z" });
  const agent = gatedAgent();

  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    scheduler.runSchedulerTick(NOW),
  );
  await until(() => agent.started.length === 2);
  assert.deepEqual([...agent.started].sort(), [SERVER_1, "srv_2"]);
  agent.open();
  await scheduler.__backupLanesIdle();

  assert.equal(agent.started.length, 3);
  for (const id of ["bkp_x", "bkp_y", "bkp_z"])
    assert.equal((await runsFor(id)).length, 1, id);
});

test("a due backup still waiting when Deplo restarts runs after it", async () => {
  await seedDue("bkp_1", { schedule: "0 3 * * *" });
  await db
    .update(backupsTable)
    .set({ queuedAt: new Date(NOW.getTime() - 3 * 60 * 60_000).toISOString() })
    .where(eq(backupsTable.id, "bkp_1"));

  await tick(NOW);

  assert.equal((await runsFor("bkp_1")).length, 1);
  const [row] = await db
    .select({ queuedAt: backupsTable.queuedAt })
    .from(backupsTable)
    .where(eq(backupsTable.id, "bkp_1"));
  assert.equal(row!.queuedAt, null);
});

// Read only at startup, a run cut there was too young to settle: it stayed "running" until the next restart.
test("a backup cut by a restart is settled by a later tick, not only at startup", async () => {
  await seedRun(db, {
    id: "r_cut",
    destinationId: "s3_1",
    databaseId: "db_x",
    status: "running",
    startedAt: new Date(Date.now() - 5 * 60 * 60_000).toISOString(),
    finishedAt: null,
  });
  await tick(new Date());
  const [run] = await db
    .select()
    .from(backupRunsTable)
    .where(eq(backupRunsTable.id, "r_cut"));
  assert.equal(run!.status, "failed");
});
