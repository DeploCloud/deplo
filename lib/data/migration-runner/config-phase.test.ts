import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { runWithIdentity } from "../../auth/request-context";
import { makeTestDb, type TestDb } from "../../db/test-harness";
import {
  migrationRuns as runsTable,
  migrationRunServers as runServersTable,
  migrationRunTargets as targetsTable,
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
import { getMigrationRun } from "../migration-import/run-queries";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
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
  await assert.rejects(
    runOnto("srv_elsewhere"),
    /no longer available to this team/,
  );
});

test("a run cut while it brought an app over picks up after the last one it finished", async () => {
  const runId = await asOwner(() => beginMigration({ url: URL_BASE }));
  for (const serviceId of ["dok-app-web", "dok-app-api"])
    await db.insert(targetsTable).values({
      id: `dtgt_${serviceId}`,
      runId,
      projectId: "dok-prj-blink",
      projectName: "Blink",
      serviceId,
    });
  const pass = async () => {
    const [row] = await db
      .select()
      .from(runsTable)
      .where(eq(runsTable.id, runId));
    await asOwner(() =>
      runConfigPhase(row, {
        kind: "dokploy",
        url: URL_BASE,
        apiKey: CONNECT.apiKey,
      }),
    );
  };
  await pass();
  // As a restart leaves it: one finished, one made but never reached its end.
  await db
    .update(targetsTable)
    .set({ state: "pending" })
    .where(eq(targetsTable.serviceId, "dok-app-api"));
  await db
    .update(runsTable)
    .set({ phase: "config" })
    .where(eq(runsTable.id, runId));
  await pass();

  const run = await asOwner(() => getMigrationRun(runId));
  const about = (name: string) =>
    run!.items.filter((i) => i.sourceName === name);
  assert.ok(
    about("blink-api").some(
      (i) => i.blocking && /Deplo restarted while/.test(i.message ?? ""),
    ),
  );
  assert.equal(
    about("blink-web").some((i) => /already in this/.test(i.message ?? "")),
    false,
    "the finished one is not brought over a second time",
  );
  const apps = await db.select().from(appsTable);
  assert.equal(apps.length, 2);
  assert.match(
    apps.find((a) => a.name === "blink-api")!.dataCopyError,
    /storage may be missing/,
  );
});
