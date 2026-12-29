import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import { writeInputs } from "@deplocloud/sdk/manifest";
import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import {
  __resetCronConnector,
  __setCronConnector,
} from "../../crons/runner/agent";
import { seedDeployment, seedServer } from "../../data/app-graph-test-helpers";
import {
  seedBackup,
  seedRun,
  settleProvisioning,
} from "../../data/backup-test-helpers";
import { FakeAgent } from "../../data/crons/cron-test-helpers";
import { listDeployments } from "../../data/deployments/deployment-queries";
import { listEnv } from "../../data/env";
import { TEAM_A, TEAM_B, USER_1 } from "../../data/identity-test-helpers";
import { __resetTestDb, __setTestDb } from "../../db/client";
import { activities } from "../../db/schema/control-plane/activity";
import { apps } from "../../db/schema/control-plane/apps";
import { backupRuns, backups } from "../../db/schema/control-plane/backups";
import { cronJobs, cronRuns } from "../../db/schema/control-plane/crons";
import { databases } from "../../db/schema/control-plane/databases";
import { deployments } from "../../db/schema/control-plane/deployments";
import {
  dnsProviders,
  domainDnsRecords,
  dnsProviderTeams,
} from "../../db/schema/control-plane/dns-providers";
import {
  appBasicAuthUsers,
  domains,
} from "../../db/schema/control-plane/domains";
import { envVars } from "../../db/schema/control-plane/env-vars";
import { extensionDecisions } from "../../db/schema/control-plane/extensions";
import {
  environments,
  folders,
  projects,
} from "../../db/schema/control-plane/projects";
import { securityIgnores } from "../../db/schema/control-plane/security-updates";
import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { nowIso } from "../../ids";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import { runWorker } from "../worker-run";
import {
  APP_A,
  APP_B,
  DB_A,
  READS,
  asAdmin,
  install,
  probeDepx,
  seedInstance,
} from "./host-test-helpers";
import { stopHost } from "./process";

// A cron has no person and no team: every write here lands on the badge alone.
const WRITES = Object.keys(writeInputs).filter((a) => a !== "apps.rollback");

let db: TestDb;
let pg: PGlite;
let probe: string;
const depx = probeDepx({ permissions: [...READS, ...WRITES, "cron"] });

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
        listInstances: async () => [],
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
  await seedInstance(db);
  probe = await install(depx);
});

type Attempt = {
  ok: boolean;
  value?: unknown;
  code?: string;
  message?: string;
};

const cron = async (action: string, input: unknown): Promise<Attempt> => {
  const o = await runWorker(
    probe,
    { group: "functions", name: "call" },
    { trigger: "cron", input: { action, input } },
  );
  assert.ok(o.ok, JSON.stringify(o));
  return o.value as Attempt;
};

const value = async <T>(action: string, input: unknown): Promise<T> => {
  const r = await cron(action, input);
  assert.ok(r.ok, `${action}: ${JSON.stringify(r)}`);
  return r.value as T;
};
const nothing = async (action: string, input: unknown) =>
  assert.equal(await value(action, input), null, action);

test("a cron makes, organizes and deletes folders, projects and environments", async () => {
  const f = await value<{ id: string; teamId: string }>("folders.create", {
    teamId: TEAM_A,
    name: "Reports",
  });
  assert.equal(f.teamId, TEAM_A);
  // The parent's team, the folder's own: neither call names it.
  const child = await value<{ id: string; teamId: string }>("folders.create", {
    name: "Old",
    parentId: f.id,
  });
  assert.equal(child.teamId, TEAM_A);
  await nothing("folders.organize", { id: child.id, name: "Older" });
  const [row] = await db.select().from(folders).where(eq(folders.id, child.id));
  assert.deepEqual([row.name, row.ownerUserId], ["Older", null]);
  await nothing("folders.delete", { id: child.id });

  const p = await value<{ id: string; environments: { id: string }[] }>(
    "projects.create",
    { teamId: TEAM_B, name: "Shop" },
  );
  await nothing("projects.organize", { id: p.id, color: "#3b82f6" });
  const e = await value<{ id: string }>("environments.manage", {
    op: "create",
    projectId: p.id,
    name: "QA",
  });
  await nothing("environments.manage", { op: "update", id: e.id, name: "QA2" });
  assert.equal(
    (await db.select().from(environments).where(eq(environments.id, e.id)))[0]
      .name,
    "QA2",
  );
  await nothing("environments.manage", { op: "delete", id: e.id });
  await nothing("projects.delete", { id: p.id });
  assert.equal((await db.select().from(projects)).length, 0);
});

test("a cron creates, configures, deploys and deletes an app, and is its author", async () => {
  const f = await value<{ id: string }>("folders.create", {
    teamId: TEAM_A,
    name: "Front",
  });
  const app = await value<{ id: string; teamId: string }>("apps.create", {
    folderId: f.id,
    name: "Web",
    source: "DOCKER_IMAGE",
    dockerImage: "nginx:alpine",
  });
  assert.equal(app.teamId, TEAM_A);
  await nothing("apps.configure", { appId: app.id, name: "Web 2" });
  await nothing("apps.move", { appId: app.id });
  const [row] = await db.select().from(apps).where(eq(apps.id, app.id));
  assert.deepEqual(
    [row.name, row.folderId, row.createdByUserId, row.createdByExtension],
    ["Web 2", null, null, "probe"],
  );

  await seedDeployment(db, { id: "dpl_q", appId: APP_B, status: "queued" });
  await nothing("apps.deploy.cancel", { id: "dpl_q" });
  const { deploymentId } = await value<{ deploymentId: string }>(
    "apps.deploy",
    { appId: APP_A },
  );
  const [dep] = await db
    .select()
    .from(deployments)
    .where(eq(deployments.id, deploymentId));
  assert.deepEqual(
    [dep.creator, dep.creatorUserId, dep.creatorExtension],
    ["probe", null, "probe"],
  );
  const shown = (await asAdmin(() => listDeployments())).find(
    (d) => d.id === deploymentId,
  );
  assert.deepEqual(
    [shown?.creatorUser?.name, shown?.creatorUser?.extension],
    ["probe", "probe"],
  );
  assert.deepEqual(await value("apps.stop", { appId: APP_A }), {
    accepted: true,
  });
  await nothing("apps.delete", { appId: app.id });
});

test("a cron writes domains, variables, logins, crons and ignores by their id alone", async () => {
  const d = await value<{ id: string }>("domains.write", {
    op: "add",
    appId: APP_A,
    name: "beta.example.com",
    port: 8080,
  });
  await nothing("domains.write", { op: "update", id: d.id, port: 9090 });
  await nothing("domains.delete", { id: d.id });

  const v = await value<{ id: string }>("apps.env.write", {
    op: "set",
    appId: APP_A,
    key: "MODE",
    value: "prod",
    secret: false,
  });
  await nothing("apps.env.write", { op: "note", id: v.id, note: "for x" });
  const [stored] = await db.select().from(envVars).where(eq(envVars.id, v.id));
  assert.deepEqual(
    [
      stored.createdByUserId,
      stored.createdByExtension,
      stored.updatedByUserId,
      stored.updatedByExtension,
    ],
    [null, "probe", null, "probe"],
  );
  // The page names the extension where it names a person.
  const shown = (await asAdmin(() => listEnv(APP_A))).find(
    (e) => e.id === v.id,
  );
  assert.deepEqual(
    [shown?.updatedBy?.name, shown?.updatedBy?.extension],
    ["probe", "probe"],
  );
  await nothing("apps.env.delete", { id: v.id });

  const u = await value<{ id: string }>("apps.basic_auth.write", {
    op: "add",
    appId: APP_A,
    username: "ops",
    password: "correct-Horse-battery-9",
  });
  const [login] = await db
    .select()
    .from(appBasicAuthUsers)
    .where(eq(appBasicAuthUsers.id, u.id));
  assert.deepEqual(
    [login.createdByUserId, login.createdByExtension],
    [null, "probe"],
  );
  await nothing("apps.basic_auth.write", { op: "remove", id: u.id });

  await nothing("apps.security.ignore", {
    op: "ignore",
    appId: APP_A,
    vulnIds: ["CVE-2026-1"],
  });
  const [ignored] = await db.select().from(securityIgnores);
  assert.deepEqual(
    [ignored.createdBy, ignored.createdByUserId, ignored.createdByExtension],
    ["probe", null, "probe"],
  );

  const agent = new FakeAgent();
  __setCronConnector(agent.connector);
  try {
    const job = await value<{ id: string }>("apps.crons.manage", {
      op: "create",
      appId: APP_A,
      name: "nightly",
      command: "true",
      schedule: "0 3 * * *",
    });
    const [j] = await db.select().from(cronJobs).where(eq(cronJobs.id, job.id));
    assert.deepEqual(
      [j.createdByUserId, j.createdByExtension],
      [null, "probe"],
    );
    await nothing("apps.crons.manage", {
      op: "switch",
      appId: APP_A,
      enabled: true,
    });
    const { runId } = await value<{ runId: string }>("apps.crons.manage", {
      op: "run",
      id: job.id,
    });
    assert.equal(
      (await db.select().from(cronRuns).where(eq(cronRuns.id, runId))).length,
      1,
    );
    // The run names its team: past that, the answer is Deplo's own.
    assert.notEqual(
      (await cron("apps.crons.manage", { op: "cancel", id: runId })).code,
      "FORBIDDEN",
    );
    await nothing("apps.crons.manage", { op: "delete", id: job.id });
  } finally {
    __resetCronConnector();
  }
});

test("a cron creates a database and writes its backups", async () => {
  await seedServer(db, "srv_ready", { provisioned: true });
  const d = await value<{ id: string; teamId: string }>("databases.create", {
    teamId: TEAM_A,
    name: "cache",
    type: "redis",
    version: "7",
    serverId: "srv_ready",
  });
  assert.equal(d.teamId, TEAM_A);
  await settleProvisioning(db);
  await nothing("databases.configure", { databaseId: d.id, name: "cache-2" });
  await nothing("databases.delete", { databaseId: d.id });
  assert.equal(
    (await db.select().from(databases).where(eq(databases.id, d.id))).length,
    0,
  );

  const b = await value<{ id: string }>("backups.schedule.write", {
    op: "create",
    name: "nightly",
    databaseId: DB_A,
    destinationId: "dst_a",
    schedule: "0 3 * * *",
  });
  await nothing("backups.schedule.write", {
    op: "switch",
    id: b.id,
    enabled: false,
  });
  await nothing("backups.schedule.write", { op: "delete", id: b.id });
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
  await nothing("backups.delete", { runId: "brun_failed" });
  assert.equal((await db.select().from(backupRuns)).length, 0);
});

test("a cron reads and flips the metrics switch", async () => {
  const run = (input: object) =>
    value("monitoring.manage", { teamId: TEAM_A, ...input });
  assert.deepEqual(await run({ op: "switch", enabled: false }), {
    saveMetrics: false,
  });
  assert.deepEqual(await run({ op: "read" }), { saveMetrics: false });
});

test("without a team the call is BAD_INPUT, and a resource gone or of another team NOT_FOUND", async () => {
  for (const [action, input] of [
    ["folders.create", { name: "Nowhere" }],
    ["folders.delete", { id: "fld_none" }],
  ] as const) {
    const r = await cron(action, input);
    assert.deepEqual([r.ok, r.code], [false, "BAD_INPUT"], action);
    assert.match(r.message!, /teamId/);
  }
  const gone = await cron("apps.deploy", { appId: "prj_none" });
  assert.deepEqual([gone.ok, gone.code], [false, "NOT_FOUND"]);
  const denied = await db
    .select({ reason: extensionDecisions.reason })
    .from(extensionDecisions)
    .where(eq(extensionDecisions.decision, "deny"));
  assert.deepEqual(
    denied.map((x) => x.reason),
    Array(3).fill("a Deplo action needs a team"),
  );
  assert.equal((await db.select().from(folders)).length, 0);

  await seedBackup(db, {
    id: "bk_b",
    teamId: TEAM_A,
    destinationId: "dst_a",
    databaseId: DB_A,
  });
  for (const [action, input] of [
    ["domains.delete", { id: "dom_a" }],
    ["apps.env.delete", { id: "env_port" }],
    ["backups.schedule.write", { op: "delete", id: "bk_b" }],
  ] as const)
    assert.equal(
      (await cron(action, { ...input, teamId: TEAM_B })).code,
      "NOT_FOUND",
      action,
    );
});

test("alone, an undeclared write is FORBIDDEN and a person's power never leaks", async () => {
  await seedDeployment(db, { id: "dpl_old", appId: APP_A, status: "ready" });
  const undeclared = await cron("apps.rollback", { deploymentId: "dpl_old" });
  assert.deepEqual([undeclared.ok, undeclared.code], [false, "FORBIDDEN"]);

  // The owner's own DNS zone is theirs: alone, the hostname is added and no record is made in it.
  await db.insert(dnsProviders).values({
    id: "dns_mine",
    userId: USER_1,
    provider: "cloudflare",
    zoneId: "z1",
    zoneName: "mine.dev",
    accountId: "acc",
    apiTokenEnc: "not-a-secret",
    createdAt: nowIso(),
    updatedAt: nowIso(),
  });
  await db
    .insert(dnsProviderTeams)
    .values({ providerId: "dns_mine", teamId: TEAM_A });
  const d = await value<{ id: string }>("domains.write", {
    op: "add",
    appId: APP_A,
    name: "app.mine.dev",
    port: 80,
  });
  assert.ok(
    (await db.select().from(domains).where(eq(domains.id, d.id))).length,
  );
  assert.equal((await db.select().from(domainDnsRecords)).length, 0);
});

test("activity names the extension, alone", async () => {
  await nothing("apps.configure", { appId: APP_A, name: "Alpha 2" });
  const f = await value<{ id: string }>("folders.create", {
    teamId: TEAM_A,
    name: "Audit",
  });
  assert.ok(f.id);
  const rows = await db
    .select({
      actor: activities.actor,
      actorUserId: activities.actorUserId,
      teamId: activities.teamId,
    })
    .from(activities)
    .where(eq(activities.actorExtension, "probe"));
  assert.ok(rows.length >= 2);
  for (const r of rows)
    assert.deepEqual(r, {
      actor: "probe",
      actorUserId: null,
      teamId: TEAM_A,
    });
});
