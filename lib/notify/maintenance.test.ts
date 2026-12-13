import { test, before, after } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { session, verification } from "../db/schema/auth";
import { seedIdentity, TEAM_A, USER_1 } from "../data/identity-test-helpers";
import {
  acquireLease,
  MAINTENANCE_SWEEP_LEASE,
  releaseLease,
} from "../scheduler/lease";
import { runMaintenanceSweep, sweepExpiredSessions } from "./maintenance";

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

test("a sweep that finds another one running leaves everything to it", async () => {
  await db.insert(verification).values({
    id: "ver_1",
    identifier: "x",
    value: "y",
    expiresAt: new Date(Date.now() - 60_000),
  });
  const other = "otherhost:1:aaaa";
  assert.ok(await acquireLease(MAINTENANCE_SWEEP_LEASE, other));
  try {
    await runMaintenanceSweep();
  } finally {
    await releaseLease(MAINTENANCE_SWEEP_LEASE, other);
  }
  assert.equal((await db.select().from(verification)).length, 1);
});

test("an expired sign-in is swept, a live one stays", async () => {
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  const row = (id: string, expiresAt: Date) => ({
    id,
    userId: USER_1,
    token: `tok_${id}`,
    expiresAt,
  });
  await db
    .insert(session)
    .values([
      row("ses_old", new Date(Date.now() - 60_000)),
      row("ses_live", new Date(Date.now() + 60_000)),
    ]);
  await sweepExpiredSessions();
  assert.deepEqual(
    (await db.select({ id: session.id }).from(session)).map((r) => r.id),
    ["ses_live"],
  );
});
