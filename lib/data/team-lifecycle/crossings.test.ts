import { test } from "node:test";
import assert from "node:assert/strict";

import { eq } from "drizzle-orm";

import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import { holdIfSuspended } from "../../deploy/build/deployment-state";
import { stopBeforeMove } from "../../deploy/build/move-start";
import { AgentUnreachableError } from "../../infra/agent-client/errors";
import type { AppStatus } from "../../types/app";
import { seedApp, seedDeployment, SERVER_1 } from "../app-graph-test-helpers";
import { TEAM_A, TEAM_B } from "../identity-test-helpers";
import { holdKeyedLock } from "../keyed-mutex";
import {
  lifecycleLock,
  reactivateTeam,
  releaseTeamSuspension,
  stopIfSuspended,
  suspendTeam,
} from "./suspension";
import {
  asked,
  calls,
  db,
  dockerRestarts,
  elsewhere,
  forgetCalls,
  moveWeb,
  pg,
  remembered,
  restarting,
  rowsLeft,
  running,
  server,
  SERVER_2,
  staff,
  statusOf,
  suspensionFixture,
  up,
} from "./suspension-test-helpers";
import {
  retryPendingStops,
  runLifecycleSweep,
  stopWhatCameBack,
} from "./sweep";

suspensionFixture();

const RAN = ["db-one", "failed", "web"];
const suspend = (teamId = TEAM_A) => staff(() => suspendTeam(teamId));
const reactivate = (teamId = TEAM_A) => staff(() => reactivateTeam(teamId));
const setApp = (id: string, status: AppStatus) =>
  db.update(appsTable).set({ status }).where(eq(appsTable.id, id));
const setDb = (status: "provisioning" | "running") =>
  db
    .update(databasesTable)
    .set({ status })
    .where(eq(databasesTable.id, "db_1"));
const started = (key: string) =>
  calls.some((c) => c === `start ${key}` || c === `reroute ${key}`);

test("suspended while it changes server, an App stops on both and comes back where its data is", async () => {
  await moveWeb();
  await seedDeployment(db, {
    id: "dpl",
    appId: "prj_web",
    status: "queued",
    serverId: SERVER_2,
  });
  const resume = await stopBeforeMove("dpl");
  assert.ok(resume && !up.has("web"));
  await db
    .update(appsTable)
    .set({
      status: "building",
      statusBeforeDeploy: "active",
      latestDeploymentId: "dpl",
    })
    .where(eq(appsTable.id, "prj_web"));

  assert.deepEqual(await suspend(), { failed: [] });
  await resume();
  assert.deepEqual(running(), []);
  assert.equal((await rowsLeft()).prj_web, null, "nothing is left to stop");

  forgetCalls();
  assert.deepEqual(await reactivate(), { failed: [] });
  assert.deepEqual(running(), RAN);
  assert.ok(!started("srv_2/web"), calls.join());
  const [web] = await db
    .select()
    .from(appsTable)
    .where(eq(appsTable.id, "prj_web"));
  assert.equal(web!.status, "active");
  assert.deepEqual(
    [web!.serverId, web!.migrateFromServerId],
    [SERVER_2, SERVER_1],
    "its next deploy still moves it",
  );
});

test("an App still answering on the server it leaves is stopped there, and on the new one", async () => {
  await moveWeb();
  elsewhere.add("srv_2/web");
  up.add("srv_2/web");
  await suspend();
  assert.deepEqual(running(), []);
  dockerRestarts("web");
  await stopWhatCameBack(SERVER_1, ["prj_web"]);
  assert.deepEqual(running(), []);
  await reactivate();
  assert.deepEqual(running(), RAN);
});

test("the server it moves to not answering, an App stops where it runs and the other is asked later", async () => {
  await moveWeb();
  elsewhere.add("srv_2/web");
  up.add("srv_2/web");
  server.offline = SERVER_2;
  const { failed } = await suspend();
  assert.deepEqual(
    failed.map((f) => f.name),
    ["prj_web"],
  );
  assert.deepEqual(running(), ["srv_2/web"]);
  server.offline = false;
  await runLifecycleSweep();
  assert.deepEqual(running(), []);
  await reactivate();
  assert.deepEqual(running(), RAN);
});

test("what came up on its own after the suspension is stopped, and owed a start", async () => {
  up.delete("db-one");
  await setDb("provisioning");
  await suspend();
  await setDb("running");
  up.add("db-one");
  await setApp("prj_idle", "starting");
  up.add("idle");
  await stopWhatCameBack(SERVER_1, ["db_1", "prj_idle"]);
  assert.deepEqual(running(), []);
  assert.deepEqual(await remembered(), [
    "db_1",
    "prj_failed",
    "prj_idle",
    "prj_web",
  ]);
  await reactivate();
  assert.deepEqual(running(), ["db-one", "failed", "idle", "web"]);
});

test("the same when a restore brought it up, and not for a deploy of Deplo's own", async () => {
  await suspend();
  for (const id of ["prj_idle", "prj_broken"]) await setApp(id, "active");
  await stopIfSuspended(TEAM_A, { kind: "app", id: "prj_idle" });
  await holdIfSuspended("dpl", "prj_broken");
  assert.equal(await statusOf("prj_broken"), "idle");
  assert.ok((await remembered()).includes("prj_idle"));
  assert.ok(!(await remembered()).includes("prj_broken"));
});

test("a cancelled deploy that lands during a reactivation does not switch the App off", async () => {
  await suspend();
  const reactivated = await holdKeyedLock(lifecycleLock(TEAM_A));
  forgetCalls();
  const landing = holdIfSuspended("dpl", "prj_web");
  await new Promise((r) => setTimeout(r, 100));
  await db
    .update(teamsTable)
    .set({ suspendedAt: null })
    .where(eq(teamsTable.id, TEAM_A));
  await setApp("prj_web", "active");
  up.add("web");
  reactivated();
  await landing;
  assert.deepEqual(calls, []);
  assert.equal(await statusOf("prj_web"), "active");
});

test("a server that does not answer is asked once, and the others are still stopped", async () => {
  await db
    .update(databasesTable)
    .set({ serverId: SERVER_2 })
    .where(eq(databasesTable.id, "db_1"));
  elsewhere.add("srv_2/db-one");
  up.delete("db-one");
  up.add("srv_2/db-one");
  server.offline = SERVER_1;
  const { failed } = await suspend();
  assert.equal(failed.length, 4);
  assert.deepEqual(running(), ["failed", "web"]);
  // The page its visitors see asks every server too.
  for (let i = 0; i < 200 && asked.length < 4; i++)
    await new Promise((r) => setTimeout(r, 5));
  forgetCalls();
  await retryPendingStops();
  assert.deepEqual(asked, [SERVER_1]);
});

test("a reactivation waits for one workload of the sweep, not for all of them", async () => {
  server.offline = true;
  await suspend();
  server.offline = false;
  let paid: Promise<unknown> | undefined;
  // Ungated: it queues at once, however slow the machine.
  server.during["stop web"] = async () =>
    void (paid = releaseTeamSuspension(TEAM_A, { actor: "Staff" }));
  await runLifecycleSweep();
  await paid;
  assert.ok(!calls.includes("stop db-one"), calls.join());
  assert.deepEqual(running(), RAN);
});

test("the sweep starts what is owed before it stops what is left", async () => {
  await seedApp(db, { id: "prj_bee", slug: "bee", teamId: TEAM_B });
  up.add("bee");
  await suspend();
  server.offline = true;
  await reactivate();
  await suspend(TEAM_B);
  server.offline = false;
  forgetCalls();
  await runLifecycleSweep();
  assert.deepEqual(running(), RAN);
  assert.equal(calls.at(-1), "stop bee", calls.join());
});

test("a database being moved or restored is stopped once that is over", async () => {
  const over = await holdKeyedLock("db_1");
  assert.deepEqual(await suspend(), { failed: [] });
  assert.deepEqual(running(), ["db-one"]);
  await stopWhatCameBack(SERVER_1, ["db_1"]);
  assert.deepEqual(running(), ["db-one"]);
  assert.ok((await rowsLeft()).db_1, "the stop is still owed");
  over();
  await runLifecycleSweep();
  assert.deepEqual(running(), []);
  await reactivate();
  assert.deepEqual(running(), RAN);
});

test("a database being moved is started once that is over", async () => {
  await suspend();
  const over = await holdKeyedLock("db_1");
  assert.deepEqual(await reactivate(), { failed: [] });
  assert.ok(!up.has("db-one"));
  assert.deepEqual(await remembered(), ["db_1"]);
  over();
  await runLifecycleSweep();
  assert.deepEqual(running(), RAN);
});

test("an App being restored is stopped once that is over", async () => {
  await setApp("prj_web", "restoring");
  const over = await holdKeyedLock("restore:prj_web");
  assert.deepEqual(await suspend(), { failed: [] });
  assert.deepEqual(running(), ["web"]);
  assert.ok((await rowsLeft()).prj_web, "the stop is still owed");
  assert.equal(await statusOf("prj_web"), "restoring");
  over();
  await runLifecycleSweep();
  assert.deepEqual(running(), []);
  await reactivate();
  assert.deepEqual(running(), RAN);
});

test("an App a dead panel left restoring is started all the same", async () => {
  await setApp("prj_web", "restoring");
  server.offline = true;
  await suspend();
  server.offline = false;
  up.delete("web");
  await reactivate();
  assert.deepEqual(running(), RAN);
  assert.equal(await statusOf("prj_web"), "active");
});

test("an App in error between two crashes is stopped too, and starts again", async () => {
  up.delete("failed");
  restarting.add("failed");
  await suspend();
  assert.ok(calls.includes("stop failed"));
  assert.ok(calls.includes("stop broken"), "it may only look off");
  assert.deepEqual(await remembered(), ["db_1", "prj_failed", "prj_web"]);
  assert.equal(await statusOf("prj_broken"), "error");
});

test("an App in error whose stop times out but works is still owed its start", async () => {
  server.during["stop failed"] = async () => {
    up.delete("failed");
    throw new AgentUnreachableError("deadline exceeded", 4);
  };
  await suspend();
  server.during = {};
  await runLifecycleSweep();
  assert.deepEqual(running(), []);
  await reactivate();
  assert.deepEqual(running(), RAN);
});

test("with nothing suspended a server's report costs one question", async (t) => {
  const query = t.mock.method(pg, "query");
  await stopWhatCameBack(SERVER_1, ["prj_web", "prj_failed", "db_1"]);
  assert.equal(query.mock.callCount(), 1);
});

test("its data being copied, an App waits for the copy before it starts", async () => {
  await moveWeb();
  await suspend();
  const copied = await holdKeyedLock("app-lifecycle:prj_web");
  assert.deepEqual(await reactivate(), { failed: [] });
  assert.ok(!up.has("web"));
  assert.deepEqual(await remembered(), ["prj_web"]);
  copied();
  await runLifecycleSweep();
  assert.deepEqual(running(), RAN);
});
