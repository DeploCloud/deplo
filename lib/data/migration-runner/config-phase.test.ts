import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { runWithIdentity } from "../../auth/request-context";
import { makeTestDb, type TestDb } from "../../db/test-harness";
import {
  migrationRuns as runsTable,
  migrationRunServers as runServersTable,
} from "../../db/schema/control-plane/migration";
import { TEAM_A } from "../identity-test-helpers";
import { SERVER_1 } from "../app-graph-test-helpers";
import {
  CONNECT,
  URL_BASE,
  USER_3,
  asOwner,
  closeMigrationHarness,
  openMigrationHarness,
  resetMigrationHarness,
} from "../migration-import/migration-import-test-helpers";
import { beginMigration } from "../migration-import/run-lifecycle";
import { runConfigPhase } from "./config-phase";

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  await openMigrationHarness(db);
});

after(() => closeMigrationHarness(db, pg));

beforeEach(() => resetMigrationHarness(db));

async function runOnto(serverId: string) {
  const runId = await asOwner(() => beginMigration({ url: URL_BASE }));
  await db
    .insert(runServersTable)
    .values({ runId, fromId: "", toId: serverId });
  const [row] = await db
    .select()
    .from(runsTable)
    .where(eq(runsTable.id, runId));
  return runWithIdentity({ userId: USER_3, teamId: TEAM_A }, () =>
    runConfigPhase(row, {
      kind: "dokploy",
      url: URL_BASE,
      apiKey: CONNECT.apiKey,
    }),
  );
}

test("a run started by a member who is not an admin still checks its machines", async () => {
  await assert.rejects(runOnto(SERVER_1), (e: Error) => {
    assert.doesNotMatch(e.message, /admin/i);
    assert.match(e.message, /Nothing came across/);
    return true;
  });
});

test("a machine the team no longer holds stops the run before anything is made", async () => {
  await assert.rejects(runOnto("srv_elsewhere"), /no longer this team's/);
});
