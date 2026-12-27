import { test, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { runWithIdentity } from "../auth/request-context";
import { SERVER_1, seedApp, seedServer } from "../data/app-graph-test-helpers";
import { seedIdentity, TEAM_A, USER_1 } from "../data/identity-test-helpers";
import { saveNotificationChannel } from "../data/notifications";
import { pruneAlerted, reportAppHealth } from "./apps";
import { __resetCooldowns } from "./cooldown";
import { __settleAlertsForTest } from "./dispatch";
import { captureFetch, type FetchCapture } from "./fetch-capture-test-helpers";

let db: TestDb;
let pg: PGlite;
let capture: FetchCapture | null = null;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  __resetCooldowns();
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

afterEach(() => {
  capture?.restore();
  capture = null;
});

test("an alerted app its server stopped reporting is forgotten, others are kept", () => {
  const alerted = new Map([
    ["prj_deleted", "srv_a"],
    ["prj_crashing", "srv_a"],
    ["prj_elsewhere", "srv_b"],
  ]);
  pruneAlerted(alerted, "srv_a", new Set(["prj_crashing", "prj_fine"]));
  assert.deepEqual([...alerted.keys()].sort(), [
    "prj_crashing",
    "prj_elsewhere",
  ]);
});

test("an app up for one reading between two crashes has not recovered", async () => {
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  await seedServer(db);
  const app = await seedApp(db, { id: "prj_loop" });
  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    saveNotificationChannel(null, {
      kind: "webhook",
      name: "",
      enabled: true,
      url: "https://ops/hook",
      target: "",
      emailFrom: "",
      emailProvider: "resend",
      smtpHost: "",
      smtpPort: 587,
      smtpUser: "",
      alerts: ["app_crash_loop"],
    }),
  );
  capture = captureFetch();
  const sent = async (reading: "crashing" | "up") => {
    await reportAppHealth(
      SERVER_1,
      reading === "crashing" ? [app] : [],
      reading === "up" ? [app] : [],
    );
    await __settleAlertsForTest();
    return capture!.calls.length;
  };

  assert.equal(await sent("crashing"), 0);
  assert.equal(await sent("crashing"), 1, "as quick as before");
  assert.equal(await sent("up"), 1);
  assert.equal(await sent("crashing"), 1);
  assert.equal(await sent("crashing"), 1, "still the same crash loop");
  assert.equal(await sent("up"), 1);
  assert.equal(await sent("up"), 2, "up twice in a row is a recovery");
  assert.equal(await sent("up"), 2);
});
