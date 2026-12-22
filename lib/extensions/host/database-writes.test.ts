import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { and, eq } from "drizzle-orm";

import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { activities } from "../../db/schema/control-plane/activity";
import { apps } from "../../db/schema/control-plane/apps";
import { backupRuns, backups } from "../../db/schema/control-plane/backups";
import { databases } from "../../db/schema/control-plane/databases";
import { extensionDecisions } from "../../db/schema/control-plane/extensions";
import { monitoringSettings } from "../../db/schema/control-plane/instance";
import { notificationAlerts } from "../../db/schema/control-plane/notifications";
import { seedRun, settleProvisioning } from "../../data/backup-test-helpers";
import { seedServer } from "../../data/app-graph-test-helpers";
import { TEAM_A, USER_1 } from "../../data/identity-test-helpers";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import { runWorker } from "../worker-run";
import { stopHost } from "./process";
import {
  APP_A,
  DB_A,
  READS,
  install,
  probeDepx,
  seedInstance,
} from "./host-test-helpers";

const WRITES = [
  "apps.console",
  "databases.create",
  "databases.configure",
  "databases.start",
  "databases.stop",
  "databases.restart",
  "databases.delete",
  "databases.console",
  "backups.run",
  "backups.schedule.write",
  "backups.restore",
  "backups.delete",
  "notifications.manage",
  "registries.manage",
  "monitoring.manage",
];
const VIEWER = "user_viewer";

let db: TestDb;
let pg: PGlite;
let probe: string;
const depx = probeDepx({
  permissions: [...READS, ...WRITES, "cron"],
  actions: { call: "view", create: "create_databases" },
});

const instance = (name: string, image: string) => ({
  name,
  service: name,
  image,
  running: true,
  exposed: true,
  user: "",
  workdir: "",
  openStdin: false,
  tty: false,
  state: "running",
  health: "",
  restartCount: 0,
  startedAtUnix: 0,
});

// A server whose stacks always come up and go away, with one running container to exec into.
const done = { ok: true, error: "" };
before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  __setAgentConnectorForTest(
    async () =>
      ({
        reroute: async () => done,
        startStack: async () => done,
        stopStack: async () => done,
        destroyStack: async () => done,
        readStack: async () => ({ exists: false }),
        // A teardown asks with its own host as the service: nothing survives it.
        listInstances: async (_id: string, slug: string, expose: string) =>
          slug === expose ? [] : [instance("deplo-run", "img")],
        exec: async (_id: string, _c: string, command: string) => ({
          stdout: `ran: ${command}\n`,
          stderr: "",
          code: 0,
          rawMode: false,
        }),
        hello: async () => ({ capabilities: [] }),
        close: () => {},
      }) as never,
  );
});

after(async () => {
  stopHost();
  __setAgentConnectorForTest();
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await truncateAll(pg);
  await seedInstance(db, [{ id: VIEWER, teamId: TEAM_A, role: "viewer" }]);
  probe = await install(depx);
});

type Attempt = { ok: boolean; value?: unknown; code?: string };

// A click by the owner unless told otherwise.
const call = async (
  action: string,
  input: unknown,
  by: { userId?: string; fn?: string } = {},
): Promise<Attempt> => {
  const o = await runWorker(
    probe,
    { group: "functions", name: by.fn ?? "call" },
    {
      trigger: "ui",
      teamId: TEAM_A,
      userId: by.userId ?? USER_1,
      input: { action, input },
    },
  );
  if (!o.ok) return { ok: false, code: (o as { code?: string }).code };
  return o.value as Attempt;
};

const nothing = { ok: true, value: null };
const accepted = { ok: true, value: { accepted: true } };
const keys = (v: unknown) => Object.keys(v as object).sort();

test("databases: a create returns the v1 Database without its secrets; the lifecycle answers at once", async () => {
  await seedServer(db, "srv_ready", { provisioned: true });
  const c = await call("databases.create", {
    name: "cache",
    type: "redis",
    version: "7",
    serverId: "srv_ready",
  });
  assert.ok(c.ok, JSON.stringify(c));
  assert.deepEqual(keys(c.value), [
    "createdAt",
    "engine",
    "environmentId",
    "id",
    "name",
    "status",
    "teamId",
    "version",
  ]);
  const d = c.value as { id: string; engine: string; status: string };
  assert.deepEqual([d.engine, d.status], ["redis", "deploying"]);
  assert.doesNotMatch(JSON.stringify(c.value), /redis:\/\/|password/i);
  await settleProvisioning(db);

  const databaseId = d.id;
  assert.deepEqual(
    await call("databases.configure", {
      databaseId,
      name: "cache-2",
      version: "8",
      resources: { memoryMb: 256 },
    }),
    nothing,
  );
  const [row] = await db
    .select()
    .from(databases)
    .where(eq(databases.id, databaseId));
  assert.deepEqual([row.name, row.version], ["cache-2", "8"]);
  for (const action of [
    "databases.stop",
    "databases.start",
    "databases.restart",
  ])
    assert.deepEqual(await call(action, { databaseId }), accepted, action);
  assert.equal(
    (await call("databases.start", { databaseId: "db_none" })).code,
    "NOT_FOUND",
  );
  assert.deepEqual(await call("databases.delete", { databaseId }), nothing);
  assert.equal(
    (await db.select().from(databases).where(eq(databases.id, databaseId)))
      .length,
    0,
  );
});

test("consoles: one command, and an app's console only once a person turned it on", async () => {
  const off = await call("apps.console", { appId: APP_A, command: "ls" });
  assert.deepEqual([off.ok, off.code], [false, "BAD_INPUT"]);
  await db.update(apps).set({ consoleEnabled: true }).where(eq(apps.id, APP_A));
  assert.deepEqual(
    await call("apps.console", { appId: APP_A, command: "ls" }),
    { ok: true, value: { output: "ran: ls" } },
  );
  assert.deepEqual(
    await call("databases.console", { databaseId: DB_A, command: "select 1" }),
    { ok: true, value: { output: "ran: select 1" } },
  );
  assert.equal(
    (await call("databases.console", { databaseId: "db_none", command: "x" }))
      .code,
    "NOT_FOUND",
  );
});

test("backups: a schedule's create returns the v1 Backup; update, switch, delete and a backup's delete return null", async () => {
  const c = await call("backups.schedule.write", {
    op: "create",
    name: "nightly",
    databaseId: DB_A,
    destinationId: "dst_a",
    schedule: "0 3 * * *",
  });
  assert.ok(c.ok, JSON.stringify(c));
  const b = c.value as { id: string; target: unknown; enabled: boolean };
  assert.deepEqual(keys(b), [
    "createdAt",
    "enabled",
    "id",
    "lastRunAt",
    "lastStatus",
    "name",
    "schedule",
    "target",
    "teamId",
    "timezone",
  ]);
  assert.deepEqual(
    [b.target, b.enabled],
    [{ kind: "database", id: DB_A }, true],
  );
  assert.deepEqual(
    await call("backups.schedule.write", {
      op: "update",
      id: b.id,
      name: "nightly-2",
      destinationId: "dst_a",
      schedule: "0 4 * * *",
      retentionCount: 3,
    }),
    nothing,
  );
  assert.deepEqual(
    await call("backups.schedule.write", {
      op: "switch",
      id: b.id,
      enabled: false,
    }),
    nothing,
  );
  const [row] = await db.select().from(backups).where(eq(backups.id, b.id));
  assert.deepEqual(
    [row.name, row.retentionCount, row.enabled],
    ["nightly-2", 3, false],
  );
  assert.deepEqual(
    await call("backups.schedule.write", { op: "delete", id: b.id }),
    nothing,
  );
  assert.equal(
    (await db.select().from(backups).where(eq(backups.id, b.id))).length,
    0,
  );

  await seedRun(db, {
    id: "brun_failed",
    destinationId: "dst_a",
    databaseId: DB_A,
    status: "failed",
    objectKey: "",
  });
  await seedRun(db, {
    id: "brun_running",
    destinationId: "dst_a",
    databaseId: DB_A,
    status: "running",
  });
  assert.deepEqual(
    await call("backups.delete", { runId: "brun_failed" }),
    nothing,
  );
  assert.equal(
    (await call("backups.delete", { runId: "brun_running" })).code,
    "BAD_INPUT",
  );
  assert.deepEqual(
    (await db.select({ id: backupRuns.id }).from(backupRuns)).map((r) => r.id),
    ["brun_running"],
  );
});

test("backups.run answers with the run once it started; backups.restore refuses an app's", async () => {
  const r = await call("backups.run", {
    databaseId: DB_A,
    destinationId: "dst_a",
  });
  assert.ok(r.ok, JSON.stringify(r));
  const { accepted: yes, runId } = r.value as {
    accepted: boolean;
    runId: string;
  };
  assert.equal(yes, true);
  const ended = async () =>
    (await db.select().from(backupRuns).where(eq(backupRuns.id, runId)))[0]
      .status !== "running";
  for (let i = 0; i < 100 && !(await ended()); i++)
    await new Promise((done) => setTimeout(done, 50));
  assert.ok(await ended());

  assert.equal(
    (await call("backups.restore", { runId: "brun_none" })).code,
    "NOT_FOUND",
  );
  await seedRun(db, {
    id: "brun_app",
    targetKind: "app",
    destinationId: "dst_a",
    appId: APP_A,
  });
  assert.equal(
    (await call("backups.restore", { runId: "brun_app" })).code,
    "UNAVAILABLE",
  );
});

test("notifications.manage: a channel speaks in events, and its address comes back masked", async () => {
  const url = "https://hooks.example.com/services/T0/secret-path";
  const c = await call("notifications.manage", {
    op: "create",
    kind: "webhook",
    name: "ops",
    enabled: true,
    url,
    events: ["backup.failed", "login.failed"],
    secret: "s3cret",
  });
  assert.ok(c.ok, JSON.stringify(c));
  const made = c.value as { id: string; events: string[]; url: string };
  assert.deepEqual(made.events.sort(), ["backup.failed", "login.failed"]);
  assert.doesNotMatch(JSON.stringify(c.value), /secret-path|s3cret/);
  const heard = await db
    .select({ alert: notificationAlerts.alertKey })
    .from(notificationAlerts)
    .where(eq(notificationAlerts.enabled, true));
  assert.ok(
    heard.some((h) => h.alert === "extension_paused"),
    "an alert with no event stays on",
  );
  const list = await call("notifications.manage", { op: "list" });
  assert.deepEqual(
    (list.value as { id: string }[]).map((x) => x.id),
    [made.id],
  );
  assert.deepEqual(
    await call("notifications.manage", { op: "delete", id: made.id }),
    nothing,
  );
  assert.equal(
    (await call("notifications.manage", { op: "delete", id: made.id })).code,
    "NOT_FOUND",
  );
});

test("registries.manage: added, listed without its password, deleted", async () => {
  assert.deepEqual(
    await call("registries.manage", {
      op: "add",
      name: "ghcr",
      type: "ghcr",
      username: "octo",
      password: "s3cret",
    }),
    nothing,
  );
  const list = await call("registries.manage", { op: "list" });
  assert.doesNotMatch(JSON.stringify(list), /s3cret/);
  const [r] = list.value as { id: string; name: string }[];
  assert.equal(r.name, "ghcr");
  assert.deepEqual(
    await call("registries.manage", { op: "delete", id: r.id }),
    nothing,
  );
});

test("monitoring.manage flips the instance's switch for whoever has the function, admin or not", async () => {
  const run = (input: object) =>
    call("monitoring.manage", input, { userId: VIEWER });
  assert.deepEqual(await run({ op: "read" }), {
    ok: true,
    value: { saveMetrics: true },
  });
  assert.deepEqual(await run({ op: "switch", enabled: false }), {
    ok: true,
    value: { saveMetrics: false },
  });
  const rows = await db.select().from(monitoringSettings);
  assert.deepEqual(
    rows.map((r) => r.saveMetrics),
    [false],
  );
});

test("a person without the function's capability is FORBIDDEN, an input past the action's capability BAD_INPUT", async () => {
  const r = await call(
    "databases.create",
    { name: "x", type: "redis", version: "7" },
    { userId: VIEWER, fn: "create" },
  );
  assert.deepEqual([r.ok, r.code], [false, "FORBIDDEN"]);

  for (const [action, input] of [
    ["databases.configure", { databaseId: DB_A, exposedPublicly: true }],
    ["databases.configure", { databaseId: DB_A, serverId: "srv_1" }],
    [
      "databases.create",
      { name: "x", type: "redis", version: "7", password: "p" },
    ],
    ["databases.delete", { databaseId: DB_A, force: true }],
    ["backups.delete", { targetKind: "database", targetId: DB_A }],
  ] as const)
    assert.equal((await call(action, input)).code, "BAD_INPUT", action);
  const offShape = await db
    .select({ action: extensionDecisions.action })
    .from(extensionDecisions)
    .where(
      and(
        eq(extensionDecisions.decision, "deny"),
        eq(extensionDecisions.action, "databases.configure"),
      ),
    );
  assert.equal(offShape.length, 2);
});

test("activity names the person, through the extension", async () => {
  assert.ok(
    (
      await call("databases.configure", {
        databaseId: DB_A,
        name: "renamed",
      })
    ).ok,
  );
  const rows = await db
    .select({
      actorUserId: activities.actorUserId,
      actorExtension: activities.actorExtension,
    })
    .from(activities)
    .where(eq(activities.databaseId, DB_A));
  assert.deepEqual(rows, [{ actorUserId: USER_1, actorExtension: "probe" }]);
});
