import { test } from "node:test";
import assert from "node:assert/strict";

import { eq } from "drizzle-orm";

import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { appPreviews } from "../../db/schema/control-plane/deployments";
import type { ContainerStat } from "../../agent/gen/index.deplo.agent.v1";
import { rerouteApp } from "../../deploy/build/reroute";
import { reconcileAppStatusFromTelemetry } from "../app-status-reconcile";
import {
  seedDeployment,
  seedPreview,
  seedServer,
  SERVER_1,
} from "../app-graph-test-helpers";
import { rerouteDatabase } from "../databases/stack";
import { TEAM_A } from "../identity-test-helpers";
import { hasPendingLock, holdKeyedLock } from "../keyed-mutex";
import { restartServerWorkloads } from "../server-maintenance";
import { reactivateApp, suspendApp } from "./app-suspension";
import { lifecycleLock, reactivateTeam, suspendTeam } from "./suspension";
import {
  calls,
  db,
  dockerRestarts,
  forgetCalls,
  remembered,
  running,
  server,
  staff,
  statusOf,
  suspensionFixture,
  up,
} from "./suspension-test-helpers";
import { retryPendingStops, stopWhatCameBack } from "./sweep";

suspensionFixture();

const report = (...ids: string[]) =>
  stopWhatCameBack(SERVER_1, ids).then(() => calls.toSorted());

test("a suspension stops what runs in error too, and reactivation starts exactly what ran", async () => {
  assert.deepEqual(await staff(() => suspendTeam(TEAM_A)), { failed: [] });
  assert.deepEqual(running(), []);
  assert.deepEqual(await remembered(), ["db_1", "prj_failed", "prj_web"]);
  assert.equal(await statusOf("prj_failed"), "idle");
  assert.equal(await statusOf("prj_broken"), "error", "it did not run");
  await staff(() => reactivateTeam(TEAM_A));
  assert.deepEqual(running(), ["db-one", "failed", "web"]);
});

test("the same for one App", async () => {
  for (const id of ["prj_failed", "prj_broken"])
    await staff(() => suspendApp(id));
  assert.deepEqual(await remembered(), ["prj_failed"]);
  for (const id of ["prj_failed", "prj_broken"])
    await staff(() => reactivateApp(id));
  assert.deepEqual(running(), ["db-one", "failed", "web"]);
});

test("a server that does not answer is asked later what ran in error", async () => {
  server.offline = true;
  const { failed } = await staff(() => suspendTeam(TEAM_A));
  assert.equal(failed.length, 5);
  server.offline = false;
  await retryPendingStops();
  assert.deepEqual(running(), []);
  assert.deepEqual(await remembered(), ["db_1", "prj_failed", "prj_web"]);
});

test("reactivated before its server answered, what was in error is left as it was", async () => {
  server.offline = true;
  await staff(() => suspendTeam(TEAM_A));
  server.offline = false;
  await staff(() => reactivateTeam(TEAM_A));
  assert.ok(!up.has("broken"), "it did not run");
  assert.ok(up.has("failed"), "it was never stopped");
});

test("what Docker brings back while its team is suspended is stopped again, and reactivation still starts only what ran", async () => {
  await staff(() => suspendTeam(TEAM_A));
  dockerRestarts("web", "idle", "broken", "db-one");
  assert.deepEqual(await report("prj_web", "prj_idle", "prj_broken", "db_1"), [
    "stop broken",
    "stop db-one",
    "stop idle",
    "stop web",
  ]);
  assert.deepEqual(running(), []);
  assert.deepEqual(await remembered(), ["db_1", "prj_failed", "prj_web"]);
  await staff(() => reactivateTeam(TEAM_A));
  assert.deepEqual(running(), ["db-one", "failed", "web"]);
});

test("only the suspended App and its previews are stopped again", async () => {
  await seedPreview(db, { id: "pv_1", appId: "prj_web", prNumber: 1 });
  const [pv] = await db.select().from(appPreviews);
  await staff(() => suspendApp("prj_web"));
  dockerRestarts("web");
  assert.deepEqual(await report("prj_web", "prj_failed", "db_1", "pv_1"), [
    "stop web",
    `stop ${pv!.deployKey}`,
  ]);
});

test("a deploy or a move of Deplo's own is left to finish; another server's report is not its business", async () => {
  await staff(() => suspendTeam(TEAM_A));
  await seedServer(db, "srv_2", { provisioned: true });
  await seedDeployment(db, { id: "dpl", appId: "prj_web", status: "building" });
  await db
    .update(appsTable)
    .set({ migrateFromServerId: "srv_2" })
    .where(eq(appsTable.id, "prj_idle"));
  dockerRestarts("web", "idle", "failed");
  assert.deepEqual(await report("prj_web", "prj_idle"), []);
  await stopWhatCameBack("srv_2", ["prj_failed", "db_1"]);
  assert.deepEqual(calls, []);
});

test("a reactivation under way is not undone", async () => {
  await staff(() => suspendTeam(TEAM_A));
  const release = await holdKeyedLock(lifecycleLock(TEAM_A));
  dockerRestarts("web");
  assert.deepEqual(await report("prj_web"), []);
  release();
});

test("a server's report stops a suspended App and never marks it active", async () => {
  await staff(() => suspendTeam(TEAM_A));
  dockerRestarts("web", "broken");
  const frame = (state: string) => [{ state } as ContainerStat];
  await reconcileAppStatusFromTelemetry(
    SERVER_1,
    new Map([
      ["prj_broken", frame("running")],
      ["prj_web", frame("restarting")],
    ]),
  );
  for (
    let i = 0;
    i < 400 && (up.size || hasPendingLock(lifecycleLock(TEAM_A)));
    i++
  )
    await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(calls.toSorted(), ["stop broken", "stop web"]);
  assert.equal(await statusOf("prj_broken"), "idle");
});

test("with nothing suspended a report stops nothing", async () => {
  assert.deepEqual(await report("prj_web", "prj_failed", "db_1"), []);
});

test("an automatic re-render does not bring a suspended App or database up", async () => {
  server.offline = true;
  await staff(() => suspendTeam(TEAM_A));
  server.offline = false;
  assert.equal(await rerouteApp("prj_failed"), "deferred");
  assert.equal(await rerouteDatabase("db_1"), "deferred");
  assert.deepEqual(calls, []);
  await staff(() => reactivateTeam(TEAM_A));
  forgetCalls();
  assert.equal(await rerouteApp("prj_failed"), "rerouted");
  assert.deepEqual(calls, ["reroute failed"]);
});

test("restarting a server's workloads leaves what is suspended off", async () => {
  await staff(() => suspendTeam(TEAM_A));
  forgetCalls();
  const r = await staff(() => restartServerWorkloads(SERVER_1));
  assert.equal(r.restarted, 0);
  assert.deepEqual(calls, []);
});
