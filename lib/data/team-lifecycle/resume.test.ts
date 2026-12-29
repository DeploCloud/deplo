import { test } from "node:test";
import assert from "node:assert/strict";

import { eq, sql } from "drizzle-orm";

import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import {
  suspensionRunning,
  teams,
} from "../../db/schema/control-plane/identity";
import { runWithIdentity } from "../../auth/request-context";
import { __settleAlertsForTest } from "../../notify/dispatch";
import { captureFetch } from "../../notify/fetch-capture-test-helpers";
import { SERVER_1 } from "../app-graph-test-helpers";
import { TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { saveNotificationChannel } from "../notifications";
import { startApp, stopApp } from "../apps/lifecycle";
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
  STAFF,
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

const failedSince = (id: string) =>
  db
    .select({ at: suspensionRunning.startFailedAt })
    .from(suspensionRunning)
    .where(eq(suspensionRunning.id, id))
    .then((r) => r[0]?.at ?? null);
const hoursLater = async (hours: number) => {
  await db.update(suspensionRunning).set({
    startFailedAt: sql`${suspensionRunning.startFailedAt} - ${hours} * interval '1 hour'`,
  });
  await runLifecycleSweep();
};
async function hook(userId: string, teamId: string): Promise<void> {
  await runWithIdentity({ userId, teamId }, () =>
    saveNotificationChannel(null, {
      kind: "webhook",
      name: "",
      enabled: true,
      url: `https://${teamId.replaceAll("_", "-")}/hook`,
      target: "",
      emailFrom: "",
      emailProvider: "resend",
      smtpHost: "",
      smtpPort: 587,
      smtpUser: "",
      alerts: ["start_given_up"],
    }),
  );
}

test("a start that fails for 24 hours is given up, and only the staff hear of it", async () => {
  await hook(USER_1, TEAM_A);
  await hook(STAFF, TEAM_B);
  const capture = captureFetch();
  try {
    await suspend();
    for (const key of ["web", "db-one"]) broken.add(key);
    await reactivate();
    await hoursLater(23);
    assert.deepEqual(await remembered(), ["db_1", "prj_web"]);
    assert.equal(capture.calls.length, 0);

    await hoursLater(1);
    assert.deepEqual(await remembered(), []);
    assert.equal(await statusOf("prj_web"), "idle", "its team can press Start");
    await __settleAlertsForTest();
    assert.deepEqual(
      [...new Set(capture.calls.map((c) => new URL(c.url).hostname))],
      [TEAM_B.replaceAll("_", "-")],
    );
    const sent = capture.calls.map((c) => JSON.stringify(c.body)).join();
    const [team] = await db
      .select({ name: teams.name })
      .from(teams)
      .where(eq(teams.id, TEAM_A));
    for (const name of ["prj_web", "one", team!.name, SERVER_1])
      assert.ok(sent.includes(name), `${name}: ${sent}`);

    forgetCalls();
    await runLifecycleSweep();
    assert.deepEqual(calls, []);
    broken.clear();
    await asOwner(() => startApp("prj_web"));
    assert.ok(up.has("web"));
  } finally {
    capture.restore();
  }
});

test("a server that does not answer is no failed start, however long", async () => {
  await suspend();
  broken.add("web");
  await reactivate();
  assert.ok(await failedSince("prj_web"));
  server.offline = true;
  await hoursLater(30);
  assert.equal(await failedSince("prj_web"), null);
  server.offline = false;
  await runLifecycleSweep();
  assert.deepEqual(await remembered(), ["prj_web"], "the 24 hours start over");
});

test("a stop is owed without end, and a new reactivation has its own 24 hours", async () => {
  await suspend();
  broken.add("web");
  await reactivate();
  await db
    .update(suspensionRunning)
    .set({ startFailedAt: "2020-01-01T00:00:00.000Z" });
  await suspend();
  await reactivate();
  assert.deepEqual(await remembered(), ["prj_web"]);

  up.add("web");
  server.offline = true;
  await suspend();
  await hoursLater(1000);
  assert.ok((await remembered()).includes("prj_web"));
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
