import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { apps as appsTable } from "../db/schema/control-plane/apps";
import {
  deployments as deploymentsTable,
  deploymentLogs,
} from "../db/schema/control-plane/deployments";
import { runWithIdentity } from "../auth/request-context";
import {
  seedIdentity,
  TRUNCATE_IDENTITY,
  TEAM_A,
  TEAM_B,
} from "./identity-test-helpers";
import {
  seedServer,
  seedApp,
  seedDeployment,
  seedPreview,
  TRUNCATE_PROJECT_GRAPH,
} from "./app-graph-test-helpers";
import {
  deleteDeployments,
  deleteAllDeployments,
} from "./deployments/cancel-and-delete";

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
  await seedApp(db, { id: SVC, teamId: TEAM_A });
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
  await seedDeployment(db, { id: "dep_live", appId: SVC, status: "ready" });
});

const remaining = async (): Promise<string[]> =>
  (await db.select({ id: deploymentsTable.id }).from(deploymentsTable))
    .map((r) => r.id)
    .sort();

const KEPT = ["dep_building", "dep_live", "dep_queued"];

test("deleteDeployments removes finished ones and leaves in-progress builds", async () => {
  const n = await as(OWNER, TEAM_A, () =>
    deleteDeployments([
      "dep_ready",
      "dep_error",
      "dep_canceled",
      "dep_queued",
      "dep_building",
    ]),
  );
  assert.equal(n, 3, "only the three finished deployments delete");
  assert.deepEqual(
    await remaining(),
    KEPT,
    "queued/building survive - they must be canceled first",
  );
});

test("deleteAllDeployments(appId) clears finished, keeps in-progress", async () => {
  const n = await as(OWNER, TEAM_A, () => deleteAllDeployments(SVC));
  assert.equal(n, 3);
  assert.deepEqual(await remaining(), KEPT);
});

test("deleteAllDeployments() sweeps the whole team's finished deployments", async () => {
  const n = await as(OWNER, TEAM_A, () => deleteAllDeployments());
  assert.equal(
    n,
    3,
    "every finished deployment the caller may manage is removed",
  );
  assert.deepEqual(await remaining(), KEPT);
});

test("deleting a deployment cascades its build logs", async () => {
  await db.insert(deploymentLogs).values({
    deploymentId: "dep_ready",
    ts: "2026-01-01T00:00:00.000Z",
    level: "info",
    text: "building…",
  });
  await as(OWNER, TEAM_A, () => deleteDeployments(["dep_ready"]));
  const logs = await db
    .select({ id: deploymentLogs.id })
    .from(deploymentLogs)
    .where(eq(deploymentLogs.deploymentId, "dep_ready"));
  assert.equal(logs.length, 0, "logs are gone via the ON DELETE CASCADE FK");
});

test("deleting the app's latest deployment leaves it pointing at the newest one left", async () => {
  await db
    .update(appsTable)
    .set({ latestDeploymentId: "dep_error" })
    .where(eq(appsTable.id, SVC));
  await as(OWNER, TEAM_A, () => deleteDeployments(["dep_error"]));
  const svc = (
    await db
      .select({ latest: appsTable.latestDeploymentId })
      .from(appsTable)
      .where(eq(appsTable.id, SVC))
  )[0]!;
  assert.equal(svc.latest, "dep_live");
});

test("the version the app runs stays, asked for by name or swept with the rest", async () => {
  await seedPreview(db, { id: "prv_1", appId: SVC, prNumber: 1 });
  await seedDeployment(db, {
    id: "dep_preview",
    appId: SVC,
    environment: "preview",
    previewId: "prv_1",
    prNumber: 1,
  });
  await assert.rejects(
    as(OWNER, TEAM_A, () => deleteDeployments(["dep_live"])),
    (e) => (e as { key?: string }).key === "deployments.runsNow",
  );
  assert.equal(
    await as(OWNER, TEAM_A, () => deleteDeployments(["dep_live", "dep_ready"])),
    1,
  );
  // A preview's newer build is not what the app runs, so it does not free the app's.
  assert.equal(
    await as(OWNER, TEAM_A, () => deleteAllDeployments(SVC)),
    3,
    "the failed, the canceled and the preview's",
  );
  assert.deepEqual(await remaining(), KEPT);
});

test("a caller can't delete another team's deployments (team isolation)", async () => {
  const n = await as(OWNER_B, TEAM_B, () =>
    deleteDeployments(["dep_ready", "dep_error"]),
  );
  assert.equal(n, 0, "foreign ids aren't found for team B");
  assert.equal(
    (await remaining()).length,
    6,
    "team A's deployments are untouched",
  );
});
