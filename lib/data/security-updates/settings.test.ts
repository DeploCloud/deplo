import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { runWithIdentity } from "../../auth/request-context";
import { __resetTestDb, __setTestDb } from "../../db/client";
import { makeTestDb, type TestDb } from "../../db/test-harness";
import { seedIdentity, TEAM_A } from "../identity-test-helpers";
import { securityUpdatesStatus } from "./settings";

let db: TestDb;
let pg: PGlite;

const ADMIN = "u_admin";
const MEMBER = "u_member";
const as = <T>(userId: string, fn: () => Promise<T>) =>
  runWithIdentity({ userId, teamId: TEAM_A }, fn);

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(
    `truncate table activities, membership_capabilities, memberships, users, teams, instance_settings restart identity cascade;`,
  );
  await seedIdentity(db, {
    users: [
      { id: ADMIN, teamId: TEAM_A, role: "owner", isInstanceAdmin: true },
      { id: MEMBER, teamId: TEAM_A, role: "member", isInstanceAdmin: false },
    ],
  });
});

test("checks have no switch, and only an instance admin reads their health", async () => {
  const s = await as(ADMIN, () => securityUpdatesStatus());
  assert.deepEqual(s, { lastCheckedAt: null, failingSince: null });
  await assert.rejects(as(MEMBER, () => securityUpdatesStatus()));
});
