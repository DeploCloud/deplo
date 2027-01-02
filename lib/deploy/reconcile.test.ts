import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";
import { asc, eq } from "drizzle-orm";

process.env.DEPLO_DATA_DIR = mkdtempSync(join(tmpdir(), "deplo-reconcile-"));

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { apps as appsTable } from "../db/schema/control-plane/apps";
import {
  appPreviews,
  deployments as deploymentsTable,
  deploymentLogs,
} from "../db/schema/control-plane/deployments";
import { seedIdentity, TEAM_A, USER_1 } from "../data/identity-test-helpers";
import {
  seedServer,
  seedApp,
  seedDeployment,
  seedPreview,
  TRUNCATE_PROJECT_GRAPH,
} from "../data/app-graph-test-helpers";
import { stopAcquiringLeases } from "../scheduler/lease";
import { __setAgentConnectorForTest } from "../infra/agent-client/connect";
import type { AgentConnection } from "../infra/agent-client/connection";
import { DEPLOY_CANCEL_CAPABILITY } from "../infra/agent-client/hello-capabilities";
import { cancelInterruptedDeploy } from "./agent-deploy-cancel";
import { __resetDeploymentLogBuffers } from "../data/deployments/logs";
import { commitOutcome } from "./build/deploy-outcome";
import { reconcileInFlightDeployments } from "./build/restart-recovery";

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __setAgentConnectorForTest();
  __resetTestDb();
  await pg.close();
});

const PROFILE = Symbol.for("deplo.instance-profile");
const slot = globalThis as Record<symbol, unknown>;
let canceled: string[] = [];
let offlineFor = 0;
// What the server agents still run, or ended moments ago, by the id each knows it by.
let known: string[] = [];

beforeEach(async () => {
  canceled = [];
  known = [];
  offlineFor = 0;
  __setAgentConnectorForTest(async (serverId) => {
    if (offlineFor-- > 0) throw new Error("server unreachable");
    return {
      hello: async () => ({ capabilities: [DEPLOY_CANCEL_CAPABILITY] }),
      cancelDeploy: async (id: string) => {
        canceled.push(`${serverId} ${id}`);
        return true;
      },
      reattach: async function* ({ deployId }: { deployId: string }) {
        if (!known.includes(`${serverId} ${deployId}`))
          throw new Error(`5 NOT_FOUND: no record of deploy "${deployId}"`);
        yield { seq: 1, log: { level: "info", text: "building" } };
      },
      close() {},
    } as unknown as AgentConnection;
  });
  __resetDeploymentLogBuffers();
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  await seedServer(db);
});

test("reconcile errors orphaned building deploys but leaves queued durable", async () => {
  await seedApp(db, { id: "prj_1", status: "building" });
  await seedApp(db, { id: "prj_2", status: "queued" });
  await seedDeployment(db, { id: "dpl_a", appId: "prj_1", status: "building" });
  await seedDeployment(db, { id: "dpl_b", appId: "prj_2", status: "queued" });
  await seedDeployment(db, { id: "dpl_c", appId: "prj_1", status: "ready" });

  const n = await reconcileInFlightDeployments();
  assert.equal(n, 1, "only the one BUILDING deploy is reconciled to error");

  const deps = await db
    .select()
    .from(deploymentsTable)
    .orderBy(asc(deploymentsTable.id));
  const byId = new Map(deps.map((d) => [d.id, d]));
  assert.equal(
    byId.get("dpl_a")!.status,
    "error",
    "orphaned building -> error",
  );
  assert.equal(
    byId.get("dpl_b")!.status,
    "queued",
    "queued is durable - left for re-drain",
  );
  assert.equal(byId.get("dpl_c")!.status, "ready", "ready is untouched");

  const proj1 = await db
    .select()
    .from(appsTable)
    .where(eq(appsTable.id, "prj_1"));
  assert.equal(
    proj1[0]!.status,
    "error",
    "the mid-build project settles off building",
  );
  const proj2 = await db
    .select()
    .from(appsTable)
    .where(eq(appsTable.id, "prj_2"));
  assert.equal(
    proj2[0]!.status,
    "queued",
    "the queued project stays queued for re-drain",
  );

  const logsA = await db
    .select()
    .from(deploymentLogs)
    .where(eq(deploymentLogs.deploymentId, "dpl_a"));
  assert.equal(logsA.length, 1);
  assert.match(logsA[0]!.text, /interrupted by a restart of the panel/);
  const logsB = await db
    .select()
    .from(deploymentLogs)
    .where(eq(deploymentLogs.deploymentId, "dpl_b"));
  assert.equal(
    logsB.length,
    0,
    "the durable queued deploy is not logged as interrupted",
  );
});

test("a deploy its server went on with is picked up again, not marked failed", async () => {
  await seedServer(db, "srv_build", { provisioned: true });
  const startedAt = new Date(Date.now() - 10 * 60_000).toISOString();
  const justNow = new Date().toISOString();
  for (const n of [1, 2, 3, 4])
    await seedApp(db, { id: `prj_${n}`, status: "building" });
  for (const n of [1, 2, 3, 4])
    await seedDeployment(db, {
      id: `dpl_${n}`,
      appId: `prj_${n}`,
      status: "building",
      serverId: "srv_1",
    });
  await db
    .update(deploymentsTable)
    .set({ startedAt, buildServerId: "srv_build" });
  await db
    .update(deploymentsTable)
    .set({ startedAt: justNow })
    .where(eq(deploymentsTable.id, "dpl_4"));
  // The first builds on its build server, the second runs its stack; no server has the others, one just begun.
  known = ["srv_build dpl_1", "srv_1 dpl_2-stack"];

  assert.equal(await reconcileInFlightDeployments(), 1);
  const deps = await db
    .select()
    .from(deploymentsTable)
    .orderBy(asc(deploymentsTable.id));
  assert.deepEqual(
    deps.map((d) => [d.id, d.status, d.startedAt]),
    [
      ["dpl_1", "queued", startedAt],
      ["dpl_2", "queued", startedAt],
      ["dpl_3", "error", startedAt],
      ["dpl_4", "queued", justNow],
    ],
  );
  const apps = await db.select().from(appsTable).orderBy(asc(appsTable.id));
  assert.deepEqual(
    apps.map((a) => a.status),
    ["queued", "queued", "error", "queued"],
  );
});

test("a deploy whose server does not answer never starts over: it may still run there", async () => {
  await seedApp(db, { id: "prj_1", status: "building" });
  await seedDeployment(db, { id: "dpl_1", appId: "prj_1", status: "building" });
  await db
    .update(deploymentsTable)
    .set({ startedAt: new Date().toISOString() });
  offlineFor = 1;
  assert.equal(await reconcileInFlightDeployments(), 1);
  assert.equal((await db.select().from(deploymentsTable))[0]!.status, "error");
});

test("a deploy that loses its server while Deplo stops is left to the next start", async (t) => {
  await seedApp(db, { id: "prj_1", status: "building" });
  await seedDeployment(db, { id: "dpl_1", appId: "prj_1", status: "building" });
  const fail = () =>
    commitOutcome(
      "dpl_1",
      { kind: "app", appId: "prj_1", teamId: TEAM_A, name: "web", slug: "web" },
      { status: "error" },
      { status: "error" },
    );
  const status = async () => [
    (await db.select().from(deploymentsTable))[0]!.status,
    (await db.select().from(appsTable))[0]!.status,
  ];
  t.after(
    () =>
      delete (globalThis as unknown as Record<symbol, unknown>)[
        Symbol.for("deplo.scheduler.lease.stopping")
      ],
  );
  stopAcquiringLeases();
  assert.equal(await fail(), false);
  assert.deepEqual(await status(), ["building", "building"]);
});

test("an app left building with no deploy on its way is let go", async () => {
  await seedApp(db, { id: "prj_1", status: "building" });
  await seedDeployment(db, { id: "dpl_1", appId: "prj_1", status: "error" });
  await reconcileInFlightDeployments();
  assert.equal((await db.select().from(appsTable))[0]!.status, "idle");
});

test("a preview a restart interrupted is settled too", async () => {
  await seedApp(db, { id: "prj_1", status: "active" });
  await seedPreview(db, {
    id: "prv_1",
    appId: "prj_1",
    prNumber: 1,
    status: "building",
  });
  await seedDeployment(db, {
    id: "dpl_p",
    appId: "prj_1",
    status: "building",
    previewId: "prv_1",
    environment: "preview",
  });
  await reconcileInFlightDeployments();
  assert.equal((await db.select().from(appPreviews))[0]!.status, "error");
});

test("an app that waits for a deploy nobody asked for is let go", async () => {
  await seedApp(db, { id: "prj_half", status: "queued" });
  await seedApp(db, { id: "prj_1", status: "queued" });
  await seedDeployment(db, { id: "dpl_q", appId: "prj_1", status: "queued" });
  await reconcileInFlightDeployments();
  const rows = await db.select().from(appsTable);
  assert.deepEqual(Object.fromEntries(rows.map((a) => [a.id, a.status])), {
    prj_half: "idle",
    prj_1: "queued",
  });
});

test("a preview that waits for a deploy nobody asked for is let go", async () => {
  await seedApp(db, { id: "prj_1", status: "active" });
  for (const [i, id] of ["prv_half", "prv_1"].entries())
    await seedPreview(db, {
      id,
      appId: "prj_1",
      prNumber: i + 1,
      status: "queued",
    });
  await seedDeployment(db, {
    id: "dpl_p",
    appId: "prj_1",
    status: "queued",
    previewId: "prv_1",
    environment: "preview",
  });
  await reconcileInFlightDeployments();
  const rows = await db.select().from(appPreviews);
  assert.deepEqual(Object.fromEntries(rows.map((p) => [p.id, p.status])), {
    prv_half: "error",
    prv_1: "queued",
  });
});

test("reconcile is idempotent - a second run finds nothing", async () => {
  await seedApp(db, { id: "prj_1", status: "active" });
  await seedDeployment(db, { id: "dpl_x", appId: "prj_1", status: "ready" });
  assert.equal(await reconcileInFlightDeployments(), 0);
});

test("what a restart interrupted is stopped on the servers that still run it, on a Deplo with Origin alone", async () => {
  await seedServer(db, "srv_build", { provisioned: true });
  await seedApp(db, { id: "prj_1", status: "building" });
  await seedDeployment(db, {
    id: "dpl_a",
    appId: "prj_1",
    status: "building",
    serverId: "srv_1",
  });
  await db
    .update(deploymentsTable)
    .set({ buildServerId: "srv_build" })
    .where(eq(deploymentsTable.id, "dpl_a"));
  const interrupted = async (profile: "standard" | "origin") => {
    slot[PROFILE] = profile;
    await db.update(deploymentsTable).set({ status: "building" });
    await reconcileInFlightDeployments();
    await new Promise((r) => setTimeout(r, 20));
  };
  await interrupted("standard");
  assert.deepEqual(canceled, []);
  await interrupted("origin");
  delete slot[PROFILE];
  for (let i = 0; i < 50 && canceled.length < 8; i++)
    await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(
    canceled.sort(),
    ["srv_1", "srv_build"].flatMap((s) =>
      ["dpl_a", "dpl_a-railpack", "dpl_a-stack", "dpl_a-volumes"].map(
        (id) => `${s} ${id}`,
      ),
    ),
  );
});

test("a server that does not answer is asked again until it does", async () => {
  offlineFor = 3;
  await cancelInterruptedDeploy("dpl_a", ["srv_1"], 1);
  assert.equal(canceled.length, 4);
});
