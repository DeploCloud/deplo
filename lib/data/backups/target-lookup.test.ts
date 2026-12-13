import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import { seedIdentity, TEAM_A, USER_1 } from "../identity-test-helpers";
import { seedServer } from "../app-graph-test-helpers";
import { anyBackupCapableServer } from "./target-lookup";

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
  await truncateAll(pg);
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
});

test("the fallback server is one the team may use and one that answers, the Deplo host first", async () => {
  await seedServer(db, "srv_hidden", { provisioned: true });
  await seedServer(db, "srv_off", { provisioned: true });
  await seedServer(db, "srv_open", { provisioned: true });
  await seedServer(db, "srv_home", { provisioned: true, deploHost: true });
  await db
    .update(serversTable)
    .set({ allTeams: false })
    .where(eq(serversTable.id, "srv_hidden"));
  await db
    .update(serversTable)
    .set({ status: "offline" })
    .where(eq(serversTable.id, "srv_off"));

  assert.equal(await anyBackupCapableServer(TEAM_A), "srv_home");
  await db
    .update(serversTable)
    .set({ status: "offline" })
    .where(eq(serversTable.id, "srv_home"));
  assert.equal(await anyBackupCapableServer(TEAM_A), "srv_open");
  await db
    .update(serversTable)
    .set({ status: "offline" })
    .where(eq(serversTable.id, "srv_open"));
  assert.equal(await anyBackupCapableServer(TEAM_A), null);
});
