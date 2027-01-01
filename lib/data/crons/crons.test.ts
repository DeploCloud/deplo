import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import {
  cronJobEnv,
  cronJobs as cronJobsTable,
  cronRuns as cronRunsTable,
} from "../../db/schema/control-plane/crons";
import { runWithIdentity } from "../../auth/request-context";
import { decryptSecret } from "../../crypto";
import { seedIdentity, TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { seedInstall, seedUpdate } from "../app-store/app-store-test-helpers";
import { seedApp, seedServer } from "../app-graph-test-helpers";
import { seedDatabase, TRUNCATE_BACKUPS } from "../backup-test-helpers";
import {
  enableCrons,
  FakeAgent,
  seedCronJob,
  seedCronRun,
  TRUNCATE_CRONS,
} from "./cron-test-helpers";
import * as cronsCrud from "./job-crud";
import * as cronsListing from "./listing";
import * as cronsRuns from "./runs";
import {
  __resetCronConnector,
  __setCronConnector,
} from "../../crons/runner/agent";

const crons = { ...cronsCrud, ...cronsListing, ...cronsRuns };

const USER_2 = "user_2";

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(`${TRUNCATE_CRONS} ${TRUNCATE_BACKUPS}
    truncate table app_build_method_settings, app_build, apps, servers,
      membership_capabilities, memberships, users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: USER_2, teamId: TEAM_B, role: "owner" },
      {
        id: "user_3",
        teamId: TEAM_A,
        role: "member",
        isInstanceAdmin: false,
        capabilities: ["view", "manage_crons"],
      },
    ],
  });
  await seedServer(db);
  await seedApp(db, { id: "prj_1", slug: "web" });
  await seedDatabase(db, { id: "db_1", name: "main" });
  await enableCrons(db, "app", "prj_1");
});

const asOwner = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

const asOtherTeam = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_2, teamId: TEAM_B }, fn);

const validJob = {
  name: "Nightly invoices",
  schedule: "0 3 * * *",
  command: "php artisan invoices:send",
};

test("another team cannot read or write this team's cron jobs", async () => {
  const id = await asOwner(
    async () => (await crons.createCronJob("app", "prj_1", validJob)).id,
  );

  await assert.rejects(
    () => asOtherTeam(() => crons.listAppCronJobs("prj_1")),
    /not found/i,
  );
  await assert.rejects(
    () =>
      asOtherTeam(() =>
        crons.updateCronJob(id, { command: "curl evil.example" }),
      ),
    /not found/i,
  );
  await assert.rejects(
    () => asOtherTeam(() => crons.deleteCronJob(id)),
    /not found/i,
  );
  await assert.rejects(
    () => asOtherTeam(() => crons.listCronRuns(id)),
    /not found/i,
  );
});

test("a database job needs database-console access as well", async () => {
  await db.execute(
    `delete from membership_capabilities where capability = 'open_database_console'`,
  );
  await assert.rejects(
    () => asOwner(() => crons.createCronJob("database", "db_1", validJob)),
    /permission/i,
  );
  await asOwner(() => crons.createCronJob("app", "prj_1", validJob));
});

test("without manage_crons nothing is readable or writable", async () => {
  await db.execute(
    `delete from membership_capabilities where capability = 'manage_crons'`,
  );
  await assert.rejects(
    () => asOwner(() => crons.listAppCronJobs("prj_1")),
    /permission|not found/i,
  );
  await assert.rejects(
    () => asOwner(() => crons.createCronJob("app", "prj_1", validJob)),
    /permission|not found/i,
  );
});

test("an app the App Store is updating shows its jobs and changes none", async () => {
  const { id } = await asOwner(() =>
    crons.createCronJob("app", "prj_1", validJob),
  );
  await seedInstall(db, "prj_1");
  await seedUpdate(db, "prj_1");

  const { jobs } = await asOwner(() => crons.listAppCronJobs("prj_1"));
  assert.deepEqual(
    jobs.map((j) => j.id),
    [id],
  );
  assert.deepEqual(await asOwner(() => crons.listCronRuns(id)), []);
  const writes: (() => Promise<unknown>)[] = [
    () => crons.updateCronJob(id, { name: "Other" }),
    () => crons.deleteCronJob(id),
    () => crons.runCronJobNow(id),
  ];
  for (const write of writes)
    await assert.rejects(() => asOwner(write), /being updated/);

  await db.execute(
    `delete from membership_capabilities where capability = 'manage_crons'`,
  );
  await assert.rejects(
    () => asOwner(() => crons.listAppCronJobs("prj_1")),
    /permission|not found/i,
  );
});

test("an unparseable schedule is refused, not stored", async () => {
  await assert.rejects(
    () =>
      asOwner(() =>
        crons.createCronJob("app", "prj_1", {
          ...validJob,
          schedule: "every night",
        }),
      ),
    /not a valid cron expression/,
  );
  assert.equal((await db.select().from(cronJobsTable)).length, 0);
});

test("a timezone is validated against Intl, not trusted", async () => {
  await assert.rejects(
    () =>
      asOwner(() =>
        crons.createCronJob("app", "prj_1", {
          ...validJob,
          timezone: "Mars/Olympus",
        }),
      ),
    /is not a timezone/,
  );
  const job = await asOwner(() =>
    crons.createCronJob("app", "prj_1", {
      ...validJob,
      timezone: "  Europe/Rome  ",
    }),
  );
  assert.equal(job.timezone, "Europe/Rome");
});

test("name and command are required and trimmed", async () => {
  await assert.rejects(
    () =>
      asOwner(() =>
        crons.createCronJob("app", "prj_1", { ...validJob, name: "   " }),
      ),
    /Give the cron job a name/,
  );
  await assert.rejects(
    () =>
      asOwner(() =>
        crons.createCronJob("app", "prj_1", { ...validJob, command: "" }),
      ),
    /a command to run/,
  );
});

test("two jobs on one app cannot share a name", async () => {
  await asOwner(() => crons.createCronJob("app", "prj_1", validJob));
  await assert.rejects(
    () => asOwner(() => crons.createCronJob("app", "prj_1", validJob)),
    /already exists/,
  );
});

test("timeout x attempts is clamped to 24 hours", async () => {
  await assert.rejects(
    () =>
      asOwner(() =>
        crons.createCronJob("app", "prj_1", {
          ...validJob,
          timeoutSeconds: 24 * 3600,
          maxAttempts: 4,
        }),
      ),
    /Lower the timeout or the attempts/,
  );
  await asOwner(() =>
    crons.createCronJob("app", "prj_1", {
      ...validJob,
      timeoutSeconds: 24 * 3600,
    }),
  );
});

test("the clamp reads the STORED value when only one side is edited", async () => {
  const job = await asOwner(() =>
    crons.createCronJob("app", "prj_1", {
      ...validJob,
      timeoutSeconds: 12 * 3600,
    }),
  );
  await assert.rejects(
    () => asOwner(() => crons.updateCronJob(job.id, { maxAttempts: 3 })),
    /Lower the timeout or the attempts/,
  );
  await asOwner(() => crons.updateCronJob(job.id, { maxAttempts: 2 }));
});

test("retention, attempts and shell are bounded", async () => {
  const bad: [Parameters<typeof crons.createCronJob>[2], RegExp][] = [
    [{ ...validJob, keepRuns: 5 }, /between 10 and 500/],
    [{ ...validJob, keepRuns: 5000 }, /between 10 and 500/],
    [{ ...validJob, maxAttempts: 9 }, /between 1 and 4/],
    [{ ...validJob, shell: "zsh" }, /sh or bash/],
    [{ ...validJob, overlap: "queue" }, /skip or allow/],
    [{ ...validJob, timeoutSeconds: 0 }, /between 1 second and 24 hours/],
  ];
  for (const [input, message] of bad) {
    await assert.rejects(
      () => asOwner(() => crons.createCronJob("app", "prj_1", input)),
      message,
    );
  }
});

test("job variables are encrypted and have no read path", async () => {
  const job = await asOwner(() =>
    crons.createCronJob("app", "prj_1", {
      ...validJob,
      env: [{ key: "API_KEY", value: "s3cr3t" }],
    }),
  );
  assert.deepEqual(job.envKeys, ["API_KEY"]);
  assert.equal(JSON.stringify(job).includes("s3cr3t"), false);

  const rows = await db
    .select()
    .from(cronJobEnv)
    .where(eq(cronJobEnv.jobId, job.id));
  assert.equal(rows.length, 1);
  assert.notEqual(rows[0].valueEnc, "s3cr3t");
});

test("a variable name must be a variable name", async () => {
  await assert.rejects(
    () =>
      asOwner(() =>
        crons.createCronJob("app", "prj_1", {
          ...validJob,
          env: [{ key: "API KEY; rm -rf /", value: "x" }],
        }),
      ),
    /not a valid variable name/,
  );
});

test("a job cannot set the server's own tool variables or a multi-line value", async () => {
  const make = (key: string, value: string) =>
    asOwner(() =>
      crons.createCronJob("app", "prj_1", {
        ...validJob,
        name: `env ${key}`,
        env: [{ key, value }],
      }),
    );
  for (const key of [
    "LD_PRELOAD",
    "ld_library_path",
    "DOCKER_HOST",
    "DOCKER_CONFIG",
    "BUILDKIT_HOST",
    "COMPOSE_FILE",
    "DEPLO_JOB_ID",
  ])
    await assert.rejects(() => make(key, "x"), /is reserved/, key);
  await assert.rejects(() => make("TOKEN", "a\nB=c"), /single line/);
  await assert.rejects(() => make("TOKEN", "a\rb"), /single line/);
  await make("PATH", "/usr/local/bin:/usr/bin");
  await make("HOME", "/app");
});

test("editing the environment replaces it wholesale", async () => {
  const job = await asOwner(() =>
    crons.createCronJob("app", "prj_1", {
      ...validJob,
      env: [
        { key: "A", value: "1" },
        { key: "B", value: "2" },
      ],
    }),
  );
  const updated = await asOwner(() =>
    crons.updateCronJob(job.id, { env: [{ key: "C", value: "3" }] }),
  );
  assert.deepEqual(updated.envKeys, ["C"]);
  assert.equal(
    (await db.select().from(cronJobEnv).where(eq(cronJobEnv.jobId, job.id)))
      .length,
    1,
  );
});

test("a job and its environment are written together or not at all", async () => {
  await assert.rejects(() =>
    asOwner(() =>
      crons.createCronJob("app", "prj_1", {
        ...validJob,
        env: [{ key: "TOKEN", value: null }],
      }),
    ),
  );
  assert.equal((await db.select().from(cronJobsTable)).length, 0);

  const job = await asOwner(() =>
    crons.createCronJob("app", "prj_1", validJob),
  );
  await assert.rejects(() =>
    asOwner(() =>
      crons.updateCronJob(job.id, {
        name: "renamed",
        env: [{ key: "TOKEN", value: null }],
      }),
    ),
  );
  const [row] = await db
    .select()
    .from(cronJobsTable)
    .where(eq(cronJobsTable.id, job.id));
  assert.equal(row!.name, validJob.name, "the patch rolled back with the env");
});

test("the view carries the master switch and the pickable services", async () => {
  await asOwner(() => crons.createCronJob("app", "prj_1", validJob));
  const view = await asOwner(() => crons.listAppCronJobs("prj_1"));
  assert.equal(view.enabled, true);
  assert.equal(view.targetKind, "app");
  assert.equal(view.jobs.length, 1);
  assert.deepEqual(view.services, ["web"]);
});

test("nextRunAt is computed in the job's zone, and only while enabled", async () => {
  const job = await asOwner(() =>
    crons.createCronJob("app", "prj_1", {
      ...validJob,
      schedule: "0 3 * * *",
      timezone: "Europe/Rome",
    }),
  );
  assert.ok(job.nextRunAt, "an enabled job says when it runs next");
  assert.equal(new Date(job.nextRunAt!).getUTCHours() === 3, false);

  const off = await asOwner(() =>
    crons.updateCronJob(job.id, { enabled: false }),
  );
  assert.equal(off.nextRunAt, null);
});

test("the master switch is per target and leaves the jobs alone", async () => {
  const job = await asOwner(() =>
    crons.createCronJob("app", "prj_1", validJob),
  );
  await asOwner(() => crons.setCronEnabled("app", "prj_1", false));

  const view = await asOwner(() => crons.listAppCronJobs("prj_1"));
  assert.equal(view.enabled, false);
  assert.equal(view.jobs.length, 1, "the jobs survive the switch");
  assert.equal(view.jobs[0].enabled, true, "and keep their own state");
  assert.equal(view.jobs[0].id, job.id);
});

test("a deleted job takes its history with it", async () => {
  await seedCronJob(db, { id: "cron_x", appId: "prj_1", name: "seeded" });
  await asOwner(() => crons.deleteCronJob("cron_x"));
  assert.equal((await db.select().from(cronJobsTable)).length, 0);
});

test("a job says whether a run is in flight right now", async () => {
  const job = await asOwner(() =>
    crons.createCronJob("app", "prj_1", validJob),
  );
  assert.equal(
    (await asOwner(() => crons.listAppCronJobs("prj_1"))).jobs[0].running,
    false,
  );

  await seedCronRun(db, { id: "cronrun_1", jobId: job.id });
  const view = await asOwner(() => crons.listAppCronJobs("prj_1"));
  assert.equal(view.jobs[0].running, true);
  assert.equal(view.jobs[0].lastStatus, null);

  await db
    .update(cronRunsTable)
    .set({ status: "succeeded" })
    .where(eq(cronRunsTable.id, "cronrun_1"));
  assert.equal(
    (await asOwner(() => crons.listAppCronJobs("prj_1"))).jobs[0].running,
    false,
  );
});

test("Run now answers with a skipped run while one is in flight", async () => {
  const job = await asOwner(() =>
    crons.createCronJob("app", "prj_1", { ...validJob, overlap: "skip" }),
  );
  await seedCronRun(db, { id: "cronrun_1", jobId: job.id });

  const run = await asOwner(() => crons.runCronJobNow(job.id));
  assert.equal(run.status, "skipped");
  assert.equal(run.trigger, "manual");
  assert.match(run.error ?? "", /still in progress/);

  const runs = await asOwner(() => crons.listCronRuns(job.id));
  assert.equal(runs.length, 2, "and it is in the history, saying why");
  assert.equal(runs.filter((r) => r.status === "running").length, 1);
});

test("Run now refuses while the master switch is off", async () => {
  const job = await asOwner(() =>
    crons.createCronJob("app", "prj_1", validJob),
  );
  await asOwner(() => crons.setCronEnabled("app", "prj_1", false));
  await assert.rejects(
    () => asOwner(() => crons.runCronJobNow(job.id)),
    /switched off/,
  );
});

test("listTeamCronJobs finds a job through the app it hangs off", async () => {
  await db
    .update(appsTable)
    .set({ name: "Web" })
    .where(eq(appsTable.id, "prj_1"));
  await asOwner(() => crons.createCronJob("app", "prj_1", validJob));

  const mine = await asOwner(() => crons.listTeamCronJobs());
  assert.deepEqual(
    mine.map((j) => [j.name, j.targetKind, j.targetRef, j.targetName]),
    [["Nightly invoices", "app", "web", "Web"]],
    "the deep link is the app's SLUG, the label is its NAME",
  );

  const theirs = await asOtherTeam(() => crons.listTeamCronJobs());
  assert.deepEqual(theirs, [], "another team sees none of it");
});

test("a job whose parent the caller cannot see is not listed", async () => {
  const id = await asOwner(
    async () => (await crons.createCronJob("app", "prj_1", validJob)).id,
  );
  await db
    .update(appsTable)
    .set({ teamId: TEAM_B })
    .where(eq(appsTable.id, "prj_1"));

  const mine = await asOwner(() => crons.listTeamCronJobs());
  assert.deepEqual(
    mine.map((j) => j.id),
    [],
    `job ${id} outlived the app it belongs to`,
  );
});

test("a variable left without a value keeps the one it had", async () => {
  const job = await asOwner(() =>
    crons.createCronJob("app", "prj_1", {
      ...validJob,
      env: [
        { key: "A", value: "1" },
        { key: "B", value: "2" },
      ],
    }),
  );
  const updated = await asOwner(() =>
    crons.updateCronJob(job.id, {
      env: [
        { key: "A", value: null },
        { key: "C", value: "3" },
      ],
    }),
  );
  assert.deepEqual(updated.envKeys, ["A", "C"]);
  const rows = await db
    .select()
    .from(cronJobEnv)
    .where(eq(cronJobEnv.jobId, job.id));
  assert.equal(decryptSecret(rows.find((r) => r.key === "A")!.valueEnc), "1");
  await assert.rejects(
    asOwner(() =>
      crons.updateCronJob(job.id, { env: [{ key: "Z", value: null }] }),
    ),
    /Give "Z" a value/,
  );
});

test("a schedule that never comes up is refused", async () => {
  await assert.rejects(
    asOwner(() =>
      crons.createCronJob("app", "prj_1", {
        ...validJob,
        schedule: "0 0 31 2 *",
      }),
    ),
    /would never run/,
  );
  const job = await asOwner(() =>
    crons.createCronJob("app", "prj_1", {
      ...validJob,
      schedule: "0 0 29 2 *",
    }),
  );
  assert.equal(job.schedule, "0 0 29 2 *");
  const named = await asOwner(() =>
    crons.updateCronJob(job.id, { schedule: "0 9 * * MON-FRI" }),
  );
  assert.equal(named.schedule, "0 9 * * MON-FRI");
  assert.ok(named.nextRunAt);
});

test("editing a job onto a container the stack does not have is refused", async () => {
  await seedApp(db, {
    id: "prj_stack",
    slug: "stack",
    source: "compose",
    compose:
      "services:\n  web:\n    image: nginx\n  worker:\n    image: alpine\n",
  });
  await enableCrons(db, "app", "prj_stack");
  const job = await asOwner(() =>
    crons.createCronJob("app", "prj_stack", { ...validJob, service: "worker" }),
  );
  await assert.rejects(
    asOwner(() => crons.updateCronJob(job.id, { service: "ghost" })),
    /No service named "ghost"/,
  );
  const view = await asOwner(() => crons.listAppCronJobs("prj_stack"));
  assert.equal(view.primaryService, "web");
  assert.deepEqual(view.services, ["web", "worker"]);
});

test("a database job cannot name a container", async () => {
  await assert.rejects(
    asOwner(() =>
      crons.createCronJob("database", "db_1", { ...validJob, service: "web" }),
    ),
    /no services to pick from/,
  );
  const view = await asOwner(() => crons.listDatabaseCronJobs("db_1"));
  assert.equal(view.primaryService, null);
});

test("running as root on an app that reaches the server takes the host grant", async () => {
  const asMember = <T>(fn: () => Promise<T>): Promise<T> =>
    runWithIdentity({ userId: "user_3", teamId: TEAM_A }, fn);
  await asMember(() =>
    crons.createCronJob("app", "prj_1", { ...validJob, user: "root" }),
  );
  await db
    .update(appsTable)
    .set({ hostReachBy: USER_1 })
    .where(eq(appsTable.id, "prj_1"));
  await assert.rejects(
    () =>
      asMember(() =>
        crons.createCronJob("app", "prj_1", {
          ...validJob,
          name: "as root",
          user: "0:0",
        }),
      ),
    /Bind server folders/,
  );
  const job = await asMember(() =>
    crons.createCronJob("app", "prj_1", {
      ...validJob,
      name: "as app",
      user: "app",
    }),
  );
  await assert.rejects(
    () => asMember(() => crons.updateCronJob(job.id, { user: "root" })),
    /Bind server folders/,
  );
  await asOwner(() => crons.updateCronJob(job.id, { user: "root" }));
});

test("every spelling of uid 0 or the root group is root", async () => {
  const asMember = <T>(fn: () => Promise<T>): Promise<T> =>
    runWithIdentity({ userId: "user_3", teamId: TEAM_A }, fn);
  await db
    .update(appsTable)
    .set({ hostReachBy: USER_1 })
    .where(eq(appsTable.id, "prj_1"));
  for (const user of [
    "00",
    "000",
    "0.0",
    "00:0",
    " 0 ",
    "app:0",
    "app:root",
    "app:00",
  ])
    await assert.rejects(
      () =>
        asMember(() =>
          crons.createCronJob("app", "prj_1", {
            ...validJob,
            name: `as ${user}`,
            user,
          }),
        ),
      /Bind server folders/,
      user,
    );
  for (const user of ["app", "1000", "1000:1000", "10"])
    await asMember(() =>
      crons.createCronJob("app", "prj_1", {
        ...validJob,
        name: `as ${user}`,
        user,
      }),
    );
});

test("an app holds at most 20 cron jobs", async () => {
  await asOwner(async () => {
    for (let i = 0; i < 20; i++)
      await crons.createCronJob("app", "prj_1", {
        ...validJob,
        name: `job ${i}`,
      });
    await assert.rejects(
      () =>
        crons.createCronJob("app", "prj_1", { ...validJob, name: "one more" }),
      /At most 20 cron jobs/,
    );
  });
});

test("renaming a job onto another job's name says so", async () => {
  const job = await asOwner(() =>
    crons.createCronJob("app", "prj_1", validJob),
  );
  await asOwner(() =>
    crons.createCronJob("app", "prj_1", { ...validJob, name: "other" }),
  );
  await assert.rejects(
    () => asOwner(() => crons.updateCronJob(job.id, { name: "other" })),
    /A cron job called "other" already exists here/,
  );
});

test("an edit with a bad variable writes nothing", async () => {
  const job = await asOwner(() =>
    crons.createCronJob("app", "prj_1", validJob),
  );
  await assert.rejects(() =>
    asOwner(() =>
      crons.updateCronJob(job.id, {
        description: "half written",
        env: [{ key: "1BAD", value: "x" }],
      }),
    ),
  );
  const [row] = await db.select().from(cronJobsTable);
  assert.equal(row.description, "");
});

test("deleting a job stops the run it has in flight", async () => {
  const agent = new FakeAgent();
  __setCronConnector(agent.connector);
  try {
    const job = await asOwner(() =>
      crons.createCronJob("app", "prj_1", validJob),
    );
    await seedCronRun(db, {
      id: "cronrun_1",
      jobId: job.id,
      agentJobId: "agentjob_1",
    });
    await asOwner(() => crons.deleteCronJob(job.id));
    assert.deepEqual(agent.killed, ["agentjob_1"]);
  } finally {
    __resetCronConnector();
  }
});

test("stopping a run that already ended says it ended", async () => {
  const job = await asOwner(() =>
    crons.createCronJob("app", "prj_1", validJob),
  );
  await seedCronRun(db, {
    id: "cronrun_1",
    jobId: job.id,
    status: "succeeded",
  });
  await assert.rejects(
    () => asOwner(() => crons.cancelCronRun("cronrun_1")),
    /already finished/,
  );
  await assert.rejects(
    () => asOtherTeam(() => crons.cancelCronRun("cronrun_1")),
    /Run not found/,
  );
});
