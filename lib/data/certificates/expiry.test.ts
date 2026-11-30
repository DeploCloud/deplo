import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import {
  seedIdentity,
  TEAM_A,
  TEAM_B,
  TRUNCATE_IDENTITY,
  USER_1,
} from "../identity-test-helpers";
import { ACME_CERT, ACME_KEY } from "../certificate-test-fixtures";
import { certificateExpiryAlerts } from "./expiry";
import { saveFoundCertificates } from "./store";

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

beforeEach(async () => {
  await pg.exec(TRUNCATE_IDENTITY);
  await pg.exec("truncate table tls_certificates cascade;");
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: "user_b", teamId: TEAM_B, role: "owner", isInstanceAdmin: false },
    ],
  });
  await saveFoundCertificates([{ certPem: ACME_CERT, keyPem: ACME_KEY }]);
});

// ACME_CERT runs out on 27 Mar 2051.
const daysBefore = (days: number) =>
  Date.parse("2051-03-27T15:44:21Z") - days * 86_400_000;

test("three weeks out the admins' teams hear it, and only them", async (t) => {
  t.mock.method(Date, "now", () => daysBefore(10));
  const { teamIds, alerts } = await certificateExpiryAlerts();
  assert.deepEqual(teamIds, [TEAM_A]);
  assert.equal(alerts.length, 1);
  assert.match(alerts[0].title, /acme\.example\.com expires in 10 days/);
  assert.equal(alerts[0].path, "/settings/certificates");
  assert.equal(alerts[0].dedupe?.state, "expiring");
});

test("past its date it says so, and before the window it says nothing", async (t) => {
  const now = t.mock.method(Date, "now", () => daysBefore(-2));
  const { alerts } = await certificateExpiryAlerts();
  assert.match(alerts[0].title, /has expired/);
  assert.equal(alerts[0].dedupe?.state, "expired");

  now.mock.mockImplementation(() => daysBefore(60));
  assert.deepEqual(await certificateExpiryAlerts(), {
    teamIds: [],
    alerts: [],
  });
});
