import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

process.env.DEPLO_DATA_DIR = mkdtempSync(join(tmpdir(), "deplo-pg-"));

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { activities } from "../../db/schema/control-plane/activity";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { folders as foldersTable } from "../../db/schema/control-plane/projects";
import {
  teamServerUsage,
  teamTraffic,
  teamWorkloadUsage,
} from "../../db/schema/control-plane/quotas";
import {
  ipAssignments,
  serverIpSubnets,
} from "../../db/schema/control-plane/network";
import { runWithIdentity } from "../../auth/request-context";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import {
  ContractVersion,
  type DeployRequest,
} from "../../agent/gen/index.deplo.agent.v1";
import {
  seedIdentity,
  TEAM_A,
  TEAM_B,
  TRUNCATE_IDENTITY,
  USER_1,
} from "../identity-test-helpers";
import {
  seedApp,
  seedDeployment,
  seedServer,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";
import { hasOwnAddresses } from "../ip-pool/held";
import { seedDatabase, TRUNCATE_BACKUPS } from "../backup-test-helpers";
import { createApp } from "../apps/create";
import { runDeploymentGuarded } from "../../deploy/build/deploy-run";
import {
  cleanTeamQuota,
  readTeamQuota,
  quotaCpuOvercommit,
  setQuotaCpuOvercommit,
  setTeamQuota,
  writeQuotaCpuOvercommit,
  writeTeamQuota,
} from "./quota";
import { setAppPriority, setDatabasePriority } from "./priority";
import { hasTeamResources, readTeamUsage, teamResources } from "./resources";

const STAFF = "user_staff";
const MEMBER = "user_member";
const PROFILE = Symbol.for("deplo.instance-profile");
const withOrigin = () => {
  (globalThis as Record<symbol, unknown>)[PROFILE] = "origin";
};
const PLAN = {
  cpuMillis: 2000,
  memoryMb: 2048,
  pids: 512,
  diskGb: 20,
  bandwidthMbit: 100,
  maxApps: 1,
  maxDatabases: 0,
  backupGb: 10,
  upgradeUrl: "https://billing.example.com/up",
};

// What a standard Deplo limits: the rest of a plan is Origin's.
const LIMITS = {
  ...PLAN,
  pids: null,
  bandwidthMbit: null,
  backupGb: null,
  upgradeUrl: null,
};

let db: TestDb;
let pg: PGlite;
let sent: DeployRequest[] = [];
const realFetch = globalThis.fetch;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  globalThis.fetch = (async () =>
    new Response("offline", { status: 503 })) as typeof fetch;
  __setAgentConnectorForTest(
    async () =>
      new Proxy(
        {},
        {
          get(_t, prop: string) {
            if (prop === "then") return undefined;
            if (prop === "close") return () => {};
            if (prop === "hello")
              return async () => ({
                contractVersion: ContractVersion.CONTRACT_VERSION_V1,
                dockerAvailable: true,
                agentVersion: "9.9.9",
                capabilities: ["deploy.network", "deploy.compose.multi"],
              });
            if (prop === "deploy")
              return async function* (req: DeployRequest) {
                sent.push(req);
                yield { seq: 1, result: { ready: true, error: "" } };
              };
            return async () => ({ ok: true, exists: false, yaml: "" });
          },
        },
      ) as unknown as AgentConnection,
  );
});
after(async () => {
  globalThis.fetch = realFetch;
  __setAgentConnectorForTest();
  __resetTestDb();
  await pg.close();
});
beforeEach(async () => {
  sent = [];
  delete (globalThis as Record<symbol, unknown>)[PROFILE];
  await pg.exec(`${TRUNCATE_BACKUPS}
    ${TRUNCATE_PROJECT_GRAPH}
    truncate table team_quotas, ip_assignments, server_ip_subnets, team_server_usage, team_workload_usage, team_traffic, activities restart identity cascade;
    ${TRUNCATE_IDENTITY}`);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
      { id: STAFF, teamId: TEAM_B, role: "owner", isInstanceAdmin: true },
      {
        id: MEMBER,
        teamId: TEAM_A,
        role: "member",
        isInstanceAdmin: false,
        capabilities: ["view"],
      },
    ],
  });
  // A Deplo with Origin asks its staff for a second factor.
  await pg.exec(
    `update users set two_factor_enabled = true where id = '${STAFF}'`,
  );
  await seedServer(db);
});

const asUser = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);
const asStaff = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: STAFF, teamId: TEAM_B }, fn);
const refusal = (key: string) => (e: unknown) =>
  (e as { key?: string }).key === key;
const teamActivity = async () =>
  (await db.select().from(activities).where(eq(activities.teamId, TEAM_A))).map(
    (a) => a.message,
  );

test("a Deplo with Origin stores a whole plan and reads it back", async () => {
  withOrigin();
  assert.deepEqual(await asStaff(() => setTeamQuota(TEAM_A, PLAN)), PLAN);
  assert.deepEqual(await readTeamQuota(TEAM_A), PLAN);
  assert.equal(await asStaff(() => setTeamQuota(TEAM_A, null)), null);
  assert.equal(await readTeamQuota(TEAM_A), null);
  assert.deepEqual((await teamActivity()).sort(), [
    "Removed this team's resource limits",
    "Set this team's resources",
  ]);
});

test("a standard Deplo takes limits, and refuses the parts of a plan", async () => {
  assert.deepEqual(await asStaff(() => setTeamQuota(TEAM_A, LIMITS)), LIMITS);
  for (const part of [
    { pids: 512 },
    { bandwidthMbit: 100 },
    { backupGb: 10 },
    { upgradeUrl: PLAN.upgradeUrl },
  ])
    await assert.rejects(
      asStaff(() => setTeamQuota(TEAM_A, { ...LIMITS, ...part })),
      refusal("teams.originOnly"),
      Object.keys(part)[0],
    );
  await assert.rejects(
    asStaff(() => setQuotaCpuOvercommit(2)),
    refusal("teams.originOnly"),
  );
  assert.deepEqual(await readTeamQuota(TEAM_A), LIMITS);
});

test("a standard Deplo shows nothing of a plan it still stores", async () => {
  await writeTeamQuota(TEAM_A, PLAN, { actor: "test" });
  assert.deepEqual(await readTeamQuota(TEAM_A), LIMITS);
  await writeTeamQuota(TEAM_A, { pids: 512 }, { actor: "test" });
  assert.equal(await readTeamQuota(TEAM_A), null);
});

test("a team has a Resources page only with a limit, an address or a subnet of its own", async () => {
  const has = () => asUser(() => hasTeamResources());
  assert.equal(await has(), false);
  await asStaff(() => setTeamQuota(TEAM_A, { memoryMb: 1024 }));
  assert.equal(await has(), true);
  await asStaff(() => setTeamQuota(TEAM_A, null));
  assert.equal(await has(), false);

  const held = {
    id: "ipa_1",
    serverId: "srv_1",
    address: "203.0.113.20",
    teamId: TEAM_A,
    teamName: "A",
    assignedBy: "test",
    assignedAt: at(0),
  };
  await db.insert(ipAssignments).values(held);
  assert.equal(await has(), true);
  assert.equal(await hasOwnAddresses("srv_1"), true);
  await db.update(ipAssignments).set({ releasedAt: at(1) });
  assert.equal(await has(), false);
  assert.equal(await hasOwnAddresses("srv_1"), false);

  await db.insert(serverIpSubnets).values({
    serverId: "srv_1",
    cidr: "203.0.113.0/28",
    use: "team",
    teamId: TEAM_A,
    createdAt: at(0),
  });
  assert.equal(await has(), true);
  assert.equal(await hasOwnAddresses("srv_1"), true);
});

test("only an instance admin sets a team's quota", async () => {
  withOrigin();
  await assert.rejects(asUser(() => setTeamQuota(TEAM_A, PLAN)));
  await assert.rejects(asUser(() => setQuotaCpuOvercommit(2)));
});

test("cleaning keeps an unset field unsold, and refuses what is out of range", () => {
  assert.deepEqual(cleanTeamQuota({ cpuMillis: 500, upgradeUrl: " " }), {
    cpuMillis: 500,
    memoryMb: null,
    pids: null,
    diskGb: null,
    bandwidthMbit: null,
    maxApps: null,
    maxDatabases: null,
    backupGb: null,
    upgradeUrl: null,
  });
  assert.throws(
    () => cleanTeamQuota({ pids: 2.5 }),
    refusal("teams.quota.outOfRange"),
  );
  assert.throws(
    () => cleanTeamQuota({ maxApps: -1 }),
    refusal("teams.quota.outOfRange"),
  );
});

test("saving every field blank removes the plan", async () => {
  withOrigin();
  await asStaff(() => setTeamQuota(TEAM_A, PLAN));
  assert.equal(await asStaff(() => setTeamQuota(TEAM_A, {})), null);
  assert.equal(await readTeamQuota(TEAM_A), null);
});

test("a range error speaks the dialog's units", () => {
  assert.throws(
    () => cleanTeamQuota({ cpuMillis: 0 }),
    /CPU \(cores\) must be between 0\.01 and 1,?024$/,
  );
  assert.throws(
    () => cleanTeamQuota({ memoryMb: 1 }),
    /Memory \(GiB\) must be between 0\.06\d* and 16,?384$/,
  );
});

test("upgradeUrl must be https", async () => {
  withOrigin();
  for (const upgradeUrl of [
    "http://billing.example.com",
    "javascript:alert(1)",
    "billing",
    `https://example.com/${"a".repeat(2048)}`,
  ])
    await assert.rejects(
      asStaff(() => setTeamQuota(TEAM_A, { upgradeUrl })),
      refusal("teams.quota.upgradeUrlInvalid"),
    );
});

test("the CPU sharing ratio is kept between 1 and 32", async () => {
  withOrigin();
  assert.equal(await quotaCpuOvercommit(), 4);
  assert.equal(await asStaff(() => setQuotaCpuOvercommit(2.54)), 2.5);
  assert.equal(await quotaCpuOvercommit(), 2.5);
  await assert.rejects(
    asStaff(() => setQuotaCpuOvercommit(64)),
    refusal("teams.quota.overcommitRange"),
  );
});

test("a team over its sold maxApps can still create an App", async () => {
  await asStaff(() => setTeamQuota(TEAM_A, LIMITS));
  for (const name of ["one", "two"])
    await asUser(() =>
      createApp({
        name,
        source: "compose",
        repo: null,
        compose: `services:\n  ${name}:\n    image: nginx:1.27\n    expose:\n      - "80"\n`,
        deploy: false,
      }),
    );
  const r = await asUser(() => teamResources());
  assert.equal(r.appCount, 2);
  assert.equal(r.quota?.maxApps, 1);
});

test("no deploy carries a team quota or a cgroup parent", async () => {
  await asStaff(() => setTeamQuota(TEAM_A, LIMITS));
  await seedApp(db, {
    id: "prj_web",
    slug: "web",
    source: "compose",
    repo: null,
    compose: "services:\n  web:\n    image: nginx:1.27\n",
  });
  await asUser(() => setAppPriority("prj_web", "high"));
  await seedDeployment(db, { id: "dpl_1", appId: "prj_web", status: "queued" });
  await runDeploymentGuarded("dpl_1");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].teamQuota, undefined);
  assert.match(sent[0].composeYaml, /nginx/);
  assert.doesNotMatch(sent[0].composeYaml, /cgroup_parent/);
});

test("priority is stored for an App and a database of the team only", async () => {
  await seedApp(db, { id: "prj_web", slug: "web" });
  await seedDatabase(db, { id: "db_main", name: "main" });
  await asUser(() => setAppPriority("prj_web", "high"));
  await asUser(() => setDatabasePriority("db_main", "low"));
  const [app] = await db
    .select()
    .from(appsTable)
    .where(eq(appsTable.id, "prj_web"));
  const [database] = await db
    .select()
    .from(databasesTable)
    .where(eq(databasesTable.id, "db_main"));
  assert.equal(app.resourcePriority, "high");
  assert.equal(database.resourcePriority, "low");
  await assert.rejects(
    asUser(() => setAppPriority("prj_web", "urgent" as "low")),
    refusal("teams.quota.priority"),
  );
  await assert.rejects(asStaff(() => setAppPriority("prj_web", "low")));
  await assert.rejects(asStaff(() => setDatabasePriority("db_main", "high")));
});

const at = (minute: number) => `2026-01-01T10:0${minute}:00.000Z`;
const month = () => new Date().toISOString().slice(0, 7);

const workload = (
  workloadId: string,
  teamId: string,
  cpuMillis: number,
  memoryBytes: number,
  minute = 0,
) => ({
  workloadId,
  teamId,
  serverId: "srv_1",
  cpuMillis,
  memoryBytes,
  sampledAt: at(minute),
});

test("usage is null while nothing has measured the team", async () => {
  await db
    .insert(teamServerUsage)
    .values({ teamId: TEAM_B, serverId: "srv_1", sampledAt: at(0) });
  assert.equal((await asUser(() => teamResources())).usage, null);
});

test("usage sums the team's samples and the current month's traffic", async () => {
  await seedServer(db, "srv_2");
  await db.insert(teamServerUsage).values([
    { teamId: TEAM_A, serverId: "srv_1", diskBytes: 100, sampledAt: at(1) },
    { teamId: TEAM_A, serverId: "srv_2", diskBytes: 20, sampledAt: at(3) },
    { teamId: TEAM_B, serverId: "srv_1", diskBytes: 9000, sampledAt: at(9) },
  ]);
  await db
    .insert(teamWorkloadUsage)
    .values([
      workload("prj_a", TEAM_A, 500, 1000, 2),
      workload("db_a", TEAM_A, 250, 40),
      workload("prj_b", TEAM_B, 4000, 8000, 9),
    ]);
  await db.insert(teamTraffic).values([
    { teamId: TEAM_A, month: month(), bytesIn: 7, bytesOut: 11 },
    { teamId: TEAM_A, month: "2000-01", bytesIn: 500, bytesOut: 500 },
    { teamId: TEAM_B, month: month(), bytesIn: 900, bytesOut: 900 },
  ]);
  const { usage } = await asUser(() => teamResources());
  assert.deepEqual(
    { ...usage, sampledAt: Date.parse(usage!.sampledAt) },
    {
      cpuMillis: 750,
      memoryBytes: 1040,
      diskBytes: 120,
      trafficInBytes: 7,
      trafficOutBytes: 11,
      sampledAt: Date.parse(at(3)),
    },
  );
});

test("each workload shows its reading; a private folder's App stays out", async () => {
  await db.insert(foldersTable).values({
    id: "fld_secret",
    teamId: TEAM_A,
    name: "Secret",
    parentId: null,
    color: null,
    ownerUserId: USER_1,
    createdAt: at(0),
    updatedAt: at(0),
  });
  await seedApp(db, { id: "prj_web", slug: "web" });
  await seedApp(db, { id: "prj_hid", slug: "hid", folderId: "fld_secret" });
  await seedDatabase(db, { id: "db_main", name: "main" });
  await db
    .insert(teamWorkloadUsage)
    .values([
      workload("prj_web", TEAM_A, 100, 10),
      workload("prj_hid", TEAM_A, 900, 90),
    ]);
  const r = await runWithIdentity({ userId: MEMBER, teamId: TEAM_A }, () =>
    teamResources(),
  );
  assert.deepEqual(
    r.workloads.map((w) => [w.id, w.cpuMillis, w.memoryBytes]),
    [
      ["prj_web", 100, 10],
      ["db_main", null, null],
    ],
  );
  // The total is the team's real one, hidden App included.
  assert.equal(r.usage!.cpuMillis, 1000);
  assert.equal(r.usage!.memoryBytes, 100);
});

test("writeTeamQuota needs nobody signed in and names who acts", async () => {
  withOrigin();
  const by = { actor: "Anna via origin" };
  assert.deepEqual(await writeTeamQuota(TEAM_A, PLAN, by), PLAN);
  assert.deepEqual(await readTeamQuota(TEAM_A), PLAN);
  assert.equal(await writeTeamQuota(TEAM_A, null, by), null);
  assert.deepEqual(
    (await db.select().from(activities)).map((a) => [a.teamId, a.actor]),
    [
      [TEAM_A, by.actor],
      [TEAM_A, by.actor],
    ],
  );
  await assert.rejects(writeTeamQuota("team_nobody", PLAN, by), {
    key: "teams.notFound",
  });
  await assert.rejects(writeTeamQuota(TEAM_A, { diskGb: 0 }, by), {
    key: "teams.quota.outOfRange",
  });
});

test("writeQuotaCpuOvercommit needs nobody signed in and keeps the range", async () => {
  const by = { actor: "origin" };
  assert.equal(await writeQuotaCpuOvercommit(2.54, by), 2.5);
  assert.equal(await quotaCpuOvercommit(), 2.5);
  await assert.rejects(writeQuotaCpuOvercommit(33, by), {
    key: "teams.quota.overcommitRange",
  });
  const [row] = await db.select().from(activities);
  assert.deepEqual([row!.teamId, row!.actor], [null, by.actor]);
});

test("readTeamUsage reads any team; the previous month has traffic alone", async () => {
  withOrigin();
  await db.insert(teamServerUsage).values({
    teamId: TEAM_A,
    serverId: "srv_1",
    diskBytes: 9,
    sampledAt: at(1),
  });
  await db.insert(teamTraffic).values([
    { teamId: TEAM_A, month: "2026-03", bytesIn: 3, bytesOut: 4 },
    { teamId: TEAM_A, month: "2026-02", bytesIn: 1, bytesOut: 2 },
    { teamId: TEAM_B, month: "2026-02", bytesIn: 70, bytesOut: 80 },
  ]);
  await writeTeamQuota(TEAM_A, PLAN, { actor: "origin" });
  // The 31st: a month back by date arithmetic would land in March again.
  const now = new Date("2026-03-31T23:00:00.000Z");
  const current = await readTeamUsage(TEAM_A, "current", now);
  assert.deepEqual(current.quota, PLAN);
  assert.equal(current.usage!.diskBytes, 9);
  assert.equal(current.usage!.trafficInBytes, 3);
  const { usage } = await readTeamUsage(TEAM_A, "previous", now);
  assert.deepEqual(usage, {
    cpuMillis: null,
    memoryBytes: null,
    diskBytes: null,
    trafficInBytes: 1,
    trafficOutBytes: 2,
    sampledAt: null,
  });
  assert.equal(
    (await readTeamUsage(TEAM_B, "current", now)).usage,
    null,
    "nothing sampled",
  );
  const april = new Date("2026-04-15T00:00:00.000Z");
  assert.equal(
    (await readTeamUsage(TEAM_B, "previous", april)).usage,
    null,
    "a month nothing counted",
  );
  await assert.rejects(readTeamUsage("team_nobody", "current"), {
    key: "teams.notFound",
  });
});

test("readTeamUsage counts what the Resources page counts", async () => {
  await seedApp(db, { id: "prj_web", slug: "web" });
  await seedDatabase(db, { id: "db_main", name: "main" });
  const mine = await asUser(() => teamResources());
  const { appCount, databaseCount } = await readTeamUsage(TEAM_A, "current");
  assert.deepEqual(
    { appCount, databaseCount },
    { appCount: mine.appCount, databaseCount: mine.databaseCount },
  );
  assert.deepEqual([appCount, databaseCount], [1, 1]);
});
