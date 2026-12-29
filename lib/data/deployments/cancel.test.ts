import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import {
  appPreviews as appPreviewsTable,
  deployments as deploymentsTable,
} from "../../db/schema/control-plane/deployments";
import { runWithIdentity } from "../../auth/request-context";
import {
  seedIdentity,
  TRUNCATE_IDENTITY,
  TEAM_A,
  TEAM_B,
} from "../identity-test-helpers";
import {
  seedServer,
  seedApp,
  seedDeployment,
  seedPreview,
  SERVER_1,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";
import { cancelAllDeployments, cancelDeployment } from "./cancel-and-delete";
import { listDeployments } from "./deployment-queries";
import { deleteApp } from "../apps/delete";
import { withKeyedLock } from "../keyed-mutex";
import { statusBeforeDeploy } from "../../deploy/build/deployment-state";
import {
  commitOutcome,
  settleIfCanceled,
} from "../../deploy/build/deploy-outcome";
import { holdingAgent, until } from "../../deploy/agent-deploy-test-helpers";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";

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

const OWNER = "u_owner";
const OWNER_B = "u_owner_b";
const SVC = "prj_svc";
const SVC2 = "prj_svc2";
const SERVER_2 = "srv_2";

const as = <T>(
  userId: string,
  teamId: string,
  fn: () => Promise<T>,
): Promise<T> => runWithIdentity({ userId, teamId }, fn);

beforeEach(async () => {
  await pg.exec(TRUNCATE_PROJECT_GRAPH);
  await pg.exec(TRUNCATE_IDENTITY);
  await seedIdentity(db, {
    teams: [
      { id: TEAM_A, slug: "alpha" },
      { id: TEAM_B, slug: "beta" },
    ],
    users: [
      { id: OWNER, teamId: TEAM_A, role: "owner" },
      { id: OWNER_B, teamId: TEAM_B, role: "owner" },
    ],
  });
  await seedServer(db);
  await seedServer(db, SERVER_2);
  await seedApp(db, { id: SVC, teamId: TEAM_A, serverId: SERVER_1 });
  await seedApp(db, {
    id: SVC2,
    teamId: TEAM_A,
    slug: "svc2",
    serverId: SERVER_2,
  });
  await seedDeployment(db, { id: "dep_ready", appId: SVC, status: "ready" });
  await seedDeployment(db, { id: "dep_error", appId: SVC, status: "error" });
  await seedDeployment(db, {
    id: "dep_canceled",
    appId: SVC,
    status: "canceled",
  });
  await seedDeployment(db, { id: "dep_queued", appId: SVC, status: "queued" });
  await seedDeployment(db, {
    id: "dep_building",
    appId: SVC,
    status: "building",
  });
});

const canceledIds = async (): Promise<string[]> =>
  (
    await db
      .select({ id: deploymentsTable.id, status: deploymentsTable.status })
      .from(deploymentsTable)
  )
    .filter((r) => r.status === "canceled")
    .map((r) => r.id)
    .sort();

test("cancelAllDeployments(appId) stops queued/building, leaves finished", async () => {
  const n = await as(OWNER, TEAM_A, () => cancelAllDeployments(SVC));
  assert.equal(n, 2, "the queued + building deployments are stopped");
  assert.deepEqual(
    await canceledIds(),
    ["dep_building", "dep_canceled", "dep_queued"],
    "the two in-progress rows join the pre-existing canceled one; ready/error untouched",
  );
});

test("cancelAllDeployments() sweeps the whole team's in-progress builds", async () => {
  await seedDeployment(db, { id: "dep_q2", appId: SVC2, status: "queued" });
  const n = await as(OWNER, TEAM_A, () => cancelAllDeployments());
  assert.equal(n, 3, "both apps' queued/building deployments are stopped");
  assert.deepEqual(await canceledIds(), [
    "dep_building",
    "dep_canceled",
    "dep_q2",
    "dep_queued",
  ]);
});

test("cancelAllDeployments returns 0 when nothing is in progress", async () => {
  await as(OWNER, TEAM_A, () => cancelAllDeployments(SVC));
  const n = await as(OWNER, TEAM_A, () => cancelAllDeployments(SVC));
  assert.equal(n, 0, "a second sweep finds no queued/building rows to stop");
});

test("a caller can't cancel another team's builds (team isolation)", async () => {
  const n = await as(OWNER_B, TEAM_B, () => cancelAllDeployments());
  assert.equal(n, 0, "team B has no in-progress builds of its own");
  assert.deepEqual(
    await canceledIds(),
    ["dep_canceled"],
    "team A's queued/building deployments are untouched",
  );
});

test("cancelAllDeployments(foreignAppId) throws, not this team's service", async () => {
  await assert.rejects(
    as(OWNER_B, TEAM_B, () => cancelAllDeployments(SVC)),
    /not found/i,
    "a cross-team appId is rejected before any write",
  );
  assert.deepEqual(
    await canceledIds(),
    ["dep_canceled"],
    "no in-progress row was flipped",
  );
});

const statusOf = async (id: string): Promise<string> =>
  (
    await db
      .select({ status: deploymentsTable.status })
      .from(deploymentsTable)
      .where(eq(deploymentsTable.id, id))
  )[0]!.status;

test("cancelAllDeployments(null, serverId) stops only that server's builds", async () => {
  await seedDeployment(db, { id: "dep_q2", appId: SVC2, status: "queued" });
  const n = await as(OWNER, TEAM_A, () => cancelAllDeployments(null, SERVER_1));
  assert.equal(n, 2, "only SVC's queued+building on SERVER_1 are stopped");
  assert.deepEqual(await canceledIds(), [
    "dep_building",
    "dep_canceled",
    "dep_queued",
  ]);
  assert.equal(
    await statusOf("dep_q2"),
    "queued",
    "SVC2's build on SERVER_2 is untouched by a SERVER_1 sweep",
  );
});

test("server filter matches the deployment's own server_id over the service's", async () => {
  await seedDeployment(db, {
    id: "dep_moved",
    appId: SVC,
    status: "queued",
    serverId: SERVER_2,
  });
  const n = await as(OWNER, TEAM_A, () => cancelAllDeployments(null, SERVER_2));
  assert.equal(n, 1, "only the build that actually ran on SERVER_2 is stopped");
  assert.equal(await statusOf("dep_moved"), "canceled");
  assert.equal(
    await statusOf("dep_queued"),
    "queued",
    "SVC's other queued build (null server_id → SERVER_1) is left",
  );
});

const appStatusOf = async (id: string): Promise<string> =>
  (
    await db
      .select({ status: appsTable.status })
      .from(appsTable)
      .where(eq(appsTable.id, id))
  )[0]!.status;

test("canceling a service's build settles the service off 'building'", async () => {
  await db
    .update(appsTable)
    .set({ status: "building" })
    .where(eq(appsTable.id, SVC));
  await as(OWNER, TEAM_A, () => cancelAllDeployments(SVC));
  assert.equal(
    await appStatusOf(SVC),
    "idle",
    "the service drops to idle (Stopped) at once, not stuck building",
  );
});

const queueDeploy = (appId: string) =>
  db
    .update(appsTable)
    .set({
      statusBeforeDeploy: statusBeforeDeploy(appsTable),
      status: "queued",
    })
    .where(eq(appsTable.id, appId));

test("stopping a build puts a running app back to active, not Stopped", async () => {
  await db
    .update(appsTable)
    .set({ status: "active" })
    .where(eq(appsTable.id, SVC));
  await queueDeploy(SVC);
  // A second deploy queued behind the first must not record "queued" as the status to go back to.
  await queueDeploy(SVC);
  await as(OWNER, TEAM_A, () => cancelAllDeployments(SVC));
  assert.equal(await appStatusOf(SVC), "active");
});

test("stopping a build keeps a stopped app stopped", async () => {
  await db
    .update(appsTable)
    .set({ status: "idle" })
    .where(eq(appsTable.id, SVC));
  await queueDeploy(SVC);
  await as(OWNER, TEAM_A, () => cancelAllDeployments(SVC));
  assert.equal(await appStatusOf(SVC), "idle");
});

test("the build worker seeing the stop restores the status too", async () => {
  await queueDeploy(SVC);
  await db
    .update(appsTable)
    .set({ status: "building", latestDeploymentId: "dep_canceled" })
    .where(eq(appsTable.id, SVC));
  const target = { appId: SVC, teamId: TEAM_A, name: "svc", slug: "svc" };
  assert.ok(await settleIfCanceled("dep_canceled", { ...target, kind: "app" }));
  assert.equal(await appStatusOf(SVC), "active");
});

test("canceling one queued build leaves the service building while another is in progress", async () => {
  await db
    .update(appsTable)
    .set({ status: "building" })
    .where(eq(appsTable.id, SVC));
  await as(OWNER, TEAM_A, () => cancelDeployment("dep_queued"));
  assert.equal(await statusOf("dep_queued"), "canceled");
  assert.equal(
    await appStatusOf(SVC),
    "building",
    "dep_building is still in progress, so the service stays building",
  );
});

test("stopping an app's queued deploy settles it while one of its previews builds", async () => {
  await db.delete(deploymentsTable);
  await seedPreview(db, { id: "prv_1", appId: SVC, prNumber: 1 });
  await seedDeployment(db, {
    id: "dep_preview",
    appId: SVC,
    status: "building",
    previewId: "prv_1",
    environment: "preview",
  });
  await seedDeployment(db, { id: "dep_prod", appId: SVC, status: "queued" });
  await queueDeploy(SVC);
  await as(OWNER, TEAM_A, () => cancelDeployment("dep_prod"));
  assert.equal(await appStatusOf(SVC), "active");
});

test("stopping a preview's queued deploy puts the preview back", async () => {
  const previewStatus = async () =>
    (await db.select().from(appPreviewsTable))[0]!.status;
  await seedPreview(db, {
    id: "prv_1",
    appId: SVC,
    prNumber: 1,
    status: "queued",
  });
  for (const id of ["dep_p1", "dep_p2"])
    await seedDeployment(db, {
      id,
      appId: SVC,
      status: "queued",
      previewId: "prv_1",
      environment: "preview",
    });
  await db
    .update(appPreviewsTable)
    .set({ statusBeforeDeploy: "active", latestDeploymentId: "dep_p2" });
  await as(OWNER, TEAM_A, () => cancelDeployment("dep_p2"));
  assert.equal(await previewStatus(), "queued", "its other deploy still runs");
  await as(OWNER, TEAM_A, () => cancelDeployment("dep_p1"));
  assert.equal(await previewStatus(), "active");
});

test("stopping a deploy queued behind a first one keeps the app running", async () => {
  await db
    .update(appsTable)
    .set({ status: "idle" })
    .where(eq(appsTable.id, SVC));
  await queueDeploy(SVC);
  await queueDeploy(SVC);
  await commitOutcome(
    "dep_building",
    { appId: SVC, teamId: TEAM_A, name: "svc", slug: "svc", kind: "app" },
    { status: "ready" },
    { status: "active" },
  );
  await db
    .update(appsTable)
    .set({ status: "building" })
    .where(eq(appsTable.id, SVC));
  await as(OWNER, TEAM_A, () => cancelDeployment("dep_queued"));
  assert.equal(await appStatusOf(SVC), "active");
});

test("canceling does not clobber a service that isn't building/queued", async () => {
  await seedDeployment(db, {
    id: "dep_active_svc2",
    appId: SVC2,
    status: "queued",
  });
  await db
    .update(appsTable)
    .set({ status: "active" })
    .where(eq(appsTable.id, SVC2));
  await as(OWNER, TEAM_A, () => cancelDeployment("dep_active_svc2"));
  assert.equal(await statusOf("dep_active_svc2"), "canceled");
  assert.equal(
    await appStatusOf(SVC2),
    "active",
    "an active service is left alone even with no builds remaining",
  );
});

const buildTimeOf = async (id: string): Promise<number | null> =>
  (
    await db
      .select({ ms: deploymentsTable.buildDurationMs })
      .from(deploymentsTable)
      .where(eq(deploymentsTable.id, id))
  )[0]!.ms;

test("stopping a running build freezes the elapsed time as its build time", async () => {
  await seedDeployment(db, {
    id: "dep_running",
    appId: SVC,
    status: "building",
    startedAt: new Date(Date.now() - 30_000).toISOString(),
  });
  await as(OWNER, TEAM_A, () => cancelDeployment("dep_running"));
  const ms = await buildTimeOf("dep_running");
  assert.ok(
    ms !== null && ms >= 29_000 && ms < 120_000,
    `expected ~30s of build time, got ${ms}`,
  );
});

test("stopping a QUEUED build leaves its build time null - it never started", async () => {
  await as(OWNER, TEAM_A, () => cancelDeployment("dep_queued"));
  assert.equal(await statusOf("dep_queued"), "canceled");
  assert.equal(await buildTimeOf("dep_queued"), null);
});

test("the bulk stop freezes elapsed time too, per row", async () => {
  await seedDeployment(db, {
    id: "dep_running2",
    appId: SVC,
    status: "building",
    startedAt: new Date(Date.now() - 10_000).toISOString(),
  });
  await as(OWNER, TEAM_A, () => cancelAllDeployments(SVC));
  const ran = await buildTimeOf("dep_running2");
  assert.ok(ran !== null && ran >= 9_000, `expected ~10s, got ${ran}`);
  assert.equal(
    await buildTimeOf("dep_queued"),
    null,
    "a never-started row in the same sweep keeps a null build time",
  );
});

test("listDeployments decorates each row with its owning server", async () => {
  await seedDeployment(db, {
    id: "dep_moved",
    appId: SVC,
    status: "ready",
    serverId: SERVER_2,
  });
  const list = await as(OWNER, TEAM_A, () => listDeployments());
  const byId = new Map(list.map((d) => [d.id, d]));
  assert.equal(
    byId.get("dep_ready")?.serverName,
    SERVER_1,
    "a null row server_id falls back to the service's current server",
  );
  assert.equal(
    byId.get("dep_moved")?.serverName,
    SERVER_2,
    "the row's own server_id wins when present",
  );
});

test("listDeployments finds a status behind newer deployments of another", async () => {
  await db.delete(deploymentsTable).where(eq(deploymentsTable.id, "dep_error"));
  await seedDeployment(db, {
    id: "dep_old_error",
    appId: SVC,
    status: "error",
    createdAt: "2020-01-01T00:00:00.000Z",
  });
  const list = await as(OWNER, TEAM_A, () =>
    listDeployments({ status: "error", limit: 1 }),
  );
  assert.deepEqual(
    list.map((d) => d.id),
    ["dep_old_error"],
  );
});

test("stopping a build tells the server agent running it to stop too", async (t) => {
  const agent = holdingAgent();
  t.after(() => __setAgentConnectorForTest());
  const run = await agent.start("dep_building");

  assert.equal(
    await as(OWNER, TEAM_A, () => cancelDeployment("dep_building")),
    true,
  );
  await until(() => agent.canceled.includes("dep_building"));
  assert.equal((await run.result).ready, false);
});

test("deleting an app stops its running and queued builds instead of waiting for them", async (t) => {
  const agent = holdingAgent();
  t.after(() => __setAgentConnectorForTest());
  const run = await agent.start("dep_building");
  // As tryAgent does: the build holds the app's lifecycle lock until it ends.
  const build = withKeyedLock(`app-lifecycle:${SVC}`, () => run.result);

  await as(OWNER, TEAM_A, () => deleteApp(SVC));
  assert.deepEqual(agent.canceled, ["dep_building"]);
  assert.equal((await build).ready, false);
  const left = await db
    .select({ id: appsTable.id })
    .from(appsTable)
    .where(eq(appsTable.id, SVC));
  assert.equal(left.length, 0);
});
