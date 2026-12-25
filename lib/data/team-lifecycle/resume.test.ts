import { test } from "node:test";
import assert from "node:assert/strict";

import { eq } from "drizzle-orm";

import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { TEAM_A } from "../identity-test-helpers";
import { stopApp } from "../apps/lifecycle";
import { setDatabaseRunning } from "../databases/lifecycle";
import { reactivateApp, suspendApp } from "./app-suspension";
import { reactivateTeam, suspendTeam } from "./suspension";
import {
  asOwner,
  broken,
  calls,
  db,
  diesAt,
  forgetCalls,
  remembered,
  running,
  server,
  staff,
  statusOf,
  suspensionFixture,
  up,
} from "./suspension-test-helpers";
import { releaseLifecycleLease, runLifecycleSweep } from "./sweep";

suspensionFixture();

const RAN = ["db-one", "failed", "web"];
const suspend = () => staff(() => suspendTeam(TEAM_A));
const reactivate = () => staff(() => reactivateTeam(TEAM_A));

test("a suspension the panel left halfway stops the rest by itself", async () => {
  await diesAt("stop web", suspend);
  assert.ok(up.has("web") && up.has("db-one"));
  await runLifecycleSweep();
  assert.deepEqual(running(), []);
  await reactivate();
  assert.deepEqual(running(), RAN);
  assert.deepEqual(await remembered(), []);
});

test("Suspend again stops what the first one left running", async () => {
  await diesAt("stop web", suspend);
  assert.deepEqual(await suspend(), { failed: [] });
  assert.deepEqual(running(), []);
  await reactivate();
  assert.deepEqual(running(), RAN);
});

test("a reactivation halfway through a suspension starts what it stopped, and nothing stops after it", async () => {
  await diesAt("stop db-one", suspend);
  await reactivate();
  assert.deepEqual(running(), RAN);
  forgetCalls();
  await runLifecycleSweep();
  assert.deepEqual(calls, []);
});

test("a reactivation the panel left halfway starts the rest by itself", async () => {
  await suspend();
  await diesAt("reroute web", reactivate);
  await runLifecycleSweep();
  assert.deepEqual(running(), RAN);
  assert.equal(await statusOf("prj_web"), "active");
  assert.deepEqual(await remembered(), []);
  assert.ok(!calls.some((c) => c.startsWith("stop")), calls.join());
  forgetCalls();
  await runLifecycleSweep();
  assert.deepEqual(calls, []);
});

test("a reactivation left halfway, after a suspension its server never heard, is not undone", async () => {
  server.offline = true;
  await suspend();
  server.offline = false;
  await diesAt("reroute web", reactivate);
  await runLifecycleSweep();
  assert.ok(!calls.some((c) => c.startsWith("stop")), calls.join());
  assert.deepEqual(running(), RAN);
  assert.deepEqual(await remembered(), []);
});

test("Reactivate again starts what the first one left off, once each", async () => {
  await suspend();
  await diesAt("reroute web", reactivate);
  assert.deepEqual(await reactivate(), { failed: [] });
  assert.deepEqual(running(), RAN);
  assert.ok(!calls.some((c) => c.endsWith("db-one")), calls.join());
});

test("a start that fails is tried again until it works", async () => {
  await suspend();
  broken.add("web");
  const { failed } = await reactivate();
  assert.deepEqual(
    failed.map((f) => f.name),
    ["prj_web"],
  );
  assert.deepEqual(await remembered(), ["prj_web"]);
  await runLifecycleSweep();
  assert.deepEqual(await remembered(), ["prj_web"]);
  broken.clear();
  await runLifecycleSweep();
  assert.deepEqual(running(), RAN);
  assert.deepEqual(await remembered(), []);
});

test("suspended again before that start worked, it is still owed", async () => {
  await suspend();
  broken.add("web");
  await reactivate();
  await suspend();
  await runLifecycleSweep();
  assert.deepEqual(running(), []);
  broken.clear();
  await reactivate();
  assert.deepEqual(running(), RAN);
});

test("suspended again after a reactivation left halfway, everything stops", async () => {
  await suspend();
  await diesAt("reroute web", reactivate);
  up.add("web");
  await suspend();
  assert.deepEqual(running(), []);
  await reactivate();
  assert.deepEqual(running(), RAN);
});

test("what its team stops after the reactivation stays stopped", async () => {
  await suspend();
  server.offline = true;
  await reactivate();
  server.offline = false;
  await asOwner(() => stopApp("prj_web"));
  await asOwner(() => setDatabaseRunning("db_1", false));
  await runLifecycleSweep();
  assert.deepEqual(running(), ["failed"]);
  assert.deepEqual(await remembered(), []);
});

test("an App in the middle of a restore or a deploy is left to it, and started if it ends off", async () => {
  await suspend();
  await db
    .update(databasesTable)
    .set({ status: "provisioning" })
    .where(eq(databasesTable.id, "db_1"));
  forgetCalls();
  assert.deepEqual(await reactivate(), { failed: [] });
  assert.ok(!calls.some((c) => c.endsWith("db-one")), calls.join());
  await db
    .update(databasesTable)
    .set({ status: "stopped" })
    .where(eq(databasesTable.id, "db_1"));
  await runLifecycleSweep();
  assert.deepEqual(running(), RAN);
});

test("one App resumes too, and its team's other Apps are left alone", async () => {
  const suspendWeb = () => staff(() => suspendApp("prj_web"));
  const reactivateWeb = () => staff(() => reactivateApp("prj_web"));
  await diesAt("stop web", suspendWeb);
  assert.deepEqual(await suspendWeb(), { failed: [] });
  assert.deepEqual(running(), ["db-one", "failed"]);

  await diesAt("reroute web", reactivateWeb);
  assert.deepEqual(await reactivateWeb(), { failed: [] });
  assert.deepEqual(running(), RAN);

  await diesAt("stop web", suspendWeb);
  await runLifecycleSweep();
  assert.deepEqual(running(), ["db-one", "failed"]);
  await diesAt("reroute web", reactivateWeb);
  await runLifecycleSweep();
  assert.deepEqual(running(), RAN);
  assert.deepEqual(await remembered(), []);
});

test("a panel stopped in the middle of the sweep leaves the next one free to finish", async () => {
  await suspend();
  await diesAt("reroute web", reactivate);
  await diesAt("reroute web", () => runLifecycleSweep());
  await runLifecycleSweep();
  assert.ok(!up.has("web"), "the lease is still held");
  await releaseLifecycleLease();
  await runLifecycleSweep();
  assert.deepEqual(running(), RAN);
});
