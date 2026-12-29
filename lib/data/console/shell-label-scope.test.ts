import { test, before, after } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { runWithIdentity } from "../../auth/request-context";
import { seedIdentity, TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { seedApp, seedServer } from "../app-graph-test-helpers";
import { seedDatabase } from "../backup-test-helpers";
import { getShellLabel } from "./index";
import { getDatabaseShellLabel } from "../databases/console";

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  await seedIdentity(db);
  await seedServer(db);
  await seedApp(db, { id: "prj_beta", teamId: TEAM_B });
  await seedDatabase(db, { id: "db_beta", teamId: TEAM_B });
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

const asAlpha = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

test("shellLabel: another team's App is not found", async () => {
  await assert.rejects(
    asAlpha(() => getShellLabel("prj_beta")),
    /App not found/,
  );
});

test("databaseShellLabel: another team's database is not found", async () => {
  await assert.rejects(
    asAlpha(() => getDatabaseShellLabel("db_beta")),
    /Database not found/,
  );
});
