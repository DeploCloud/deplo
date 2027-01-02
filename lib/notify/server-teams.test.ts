import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, truncateAll, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { runWithIdentity } from "../auth/request-context";
import { seedApp, seedServer } from "../data/app-graph-test-helpers";
import { seedIdentity, TEAM_A, TEAM_B } from "../data/identity-test-helpers";
import { memberships } from "../db/schema/control-plane/access-control";
import { nowIso } from "../ids";
import { saveNotificationChannel } from "../data/notifications";
import type { AlertKey } from "../types/notification";
import { captureFetch, type FetchCapture } from "./fetch-capture-test-helpers";
import { __resetCooldowns } from "./cooldown";
import {
  __settleAlertsForTest,
  dispatchAlertNow,
  dispatchInstanceAlert,
  dispatchServerAlertNow,
} from "./dispatch";
import { teamsForServerAlerts } from "./server-teams";

const PROFILE = Symbol.for("deplo.instance-profile");
const withOrigin = () => {
  (globalThis as Record<symbol, unknown>)[PROFILE] = "origin";
};

let db: TestDb;
let pg: PGlite;
let capture: FetchCapture | null = null;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

// TEAM_A is a customer's, with the staff as a plain member; TEAM_B is the staff's own.
beforeEach(async () => {
  await truncateAll(pg);
  delete (globalThis as Record<symbol, unknown>)[PROFILE];
  __resetCooldowns();
  await seedIdentity(db, {
    users: [
      { id: "customer", teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
      { id: "staff", teamId: TEAM_B, role: "owner", isInstanceAdmin: true },
    ],
  });
  await db.insert(memberships).values({
    id: "mem_staff_in_a",
    userId: "staff",
    teamId: TEAM_A,
    role: "member",
    createdAt: nowIso(),
  });
  await seedServer(db);
  await seedApp(db, { id: "prj_a", teamId: TEAM_A });
  await seedApp(db, { id: "prj_b", teamId: TEAM_B });
});

afterEach(() => {
  capture?.restore();
  capture = null;
});

async function channels(alerts: AlertKey[]): Promise<void> {
  for (const [userId, teamId, host] of [
    ["customer", TEAM_A, "customer"],
    ["staff", TEAM_B, "staff"],
  ])
    await runWithIdentity({ userId, teamId }, () =>
      saveNotificationChannel(null, {
        kind: "webhook",
        name: "",
        enabled: true,
        url: `https://${host}/hook`,
        target: "",
        emailFrom: "",
        emailProvider: "resend",
        smtpHost: "",
        smtpPort: 587,
        smtpUser: "",
        alerts,
      }),
    );
  capture = captureFetch();
}

const reached = () => capture!.calls.map((c) => new URL(c.url).hostname).sort();
const alert = (key: AlertKey) => ({ key, title: "t", body: "b" });

test("standard: a server alert reaches every team with workloads there, as before", async () => {
  await channels(["server_offline"]);
  await dispatchServerAlertNow("srv_1", alert("server_offline"));
  assert.deepEqual(reached(), ["customer", "staff"]);
});

test("Origin: a server alert reaches only teams an instance admin owns", async () => {
  await channels(["server_offline"]);
  withOrigin();
  await dispatchServerAlertNow("srv_1", alert("server_offline"));
  assert.deepEqual(reached(), ["staff"]);
});

test("Origin: an instance alert never reaches a customer team", async () => {
  await channels(["extension_paused"]);
  withOrigin();
  dispatchInstanceAlert(alert("extension_paused"));
  await __settleAlertsForTest();
  assert.deepEqual(reached(), ["staff"]);
});

test("Origin: an App alert still reaches its own team", async () => {
  await channels(["deployment_failed"]);
  withOrigin();
  await dispatchAlertNow({ teamId: TEAM_A, ...alert("deployment_failed") });
  assert.deepEqual(reached(), ["customer"]);
});

// c46: two teams created in the same instant tied for the first: a server no team uses alerts the same one each time.
test("a server no team uses alerts the oldest team, the lower id on a tie", async () => {
  await pg.exec(
    `update teams set created_at = '2026-01-01T00:00:00.000Z' where id in ('${TEAM_A}', '${TEAM_B}');`,
  );
  // Rewritten last, TEAM_A is the row a scan meets second.
  await pg.exec(`update teams set name = name where id = '${TEAM_A}';`);
  assert.deepEqual(await teamsForServerAlerts("srv_nobody"), [TEAM_A]);
});
