import {
  asOwner,
  CONNECT,
  closeHarness,
  openHarness,
  openRun,
  resetHarness,
  seedMigrationHostServer,
  state,
} from "../migration-data/migration-data-test-helpers";

import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import { eq } from "drizzle-orm";

import type { TestDb } from "../../db/test-harness";
import { encryptSecret } from "../../crypto";
import {
  migrationRuns as runsTable,
  migrationRunTargets as targetsTable,
} from "../../db/schema/control-plane/migration";
import { runDataPhase } from "./data-phase";

let db: TestDb;

before(async () => {
  db = await openHarness();
});

after(closeHarness);

beforeEach(resetHarness);

test("a service whose copy failed is in the run's summary, not only on its own line", async () => {
  await seedMigrationHostServer();
  state.notFoundVolumes.add("blink-web-abc_uploads");
  const runId = await openRun();
  const [row] = await db
    .select()
    .from(runsTable)
    .where(eq(runsTable.id, runId));

  await asOwner(() =>
    runDataPhase(row, { kind: "dokploy", ...CONNECT }).catch(() => {}),
  );

  const summary = await db.execute(
    `select message from migration_run_items where run_id = '${runId}' and source_kind = 'run'`,
  );
  assert.match(
    String(summary.rows[0]?.message),
    /The data of 1 service did not come across/,
    JSON.stringify(summary.rows),
  );
});

test("a run that ends starts again what it stopped and did not copy", async () => {
  await seedMigrationHostServer();
  state.silentServices.add("dok-app-web");
  state.startAnswers = true;
  const runId = await openRun();
  const target = (id: string, serviceId: string, stoppedKind: string) => ({
    id,
    runId,
    projectId: "dok-prj-blink",
    projectName: "Blink",
    serviceId,
    state: "done",
    stoppedAt: "2026-01-01T00:00:00.000Z",
    stoppedKind,
  });
  await db
    .insert(targetsTable)
    .values([
      target("dtgt_web", "dok-app-web", "application"),
      target("dtgt_db", "dok-pg-1", "postgres"),
    ]);
  const [row] = await db
    .select()
    .from(runsTable)
    .where(eq(runsTable.id, runId));

  await asOwner(() =>
    runDataPhase(
      { ...row, apiKeyEnc: encryptSecret(CONNECT.apiKey) },
      { kind: "dokploy", ...CONNECT },
    ),
  );

  assert.ok(state.calls.includes("application.start"), state.calls.join(" "));
  assert.equal(
    state.calls.includes("postgres.start"),
    false,
    "its data came across, so it stays stopped there",
  );
  const said = await db.execute(
    `select message from migration_run_items where run_id = '${runId}' and source_kind = 'run'`,
  );
  assert.match(
    said.rows.map((r) => String(r.message)).join(" | "),
    /1 service was started again/,
  );
  const [run] = await db
    .select()
    .from(runsTable)
    .where(eq(runsTable.id, runId));
  assert.equal(run.status, "done");
});

test("a service the panel would not describe holds its app, never starts it empty", async () => {
  await seedMigrationHostServer();
  state.silentServices.add("dok-app-web");
  const runId = await openRun();
  const [row] = await db
    .select()
    .from(runsTable)
    .where(eq(runsTable.id, runId));

  await asOwner(() => runDataPhase(row, { kind: "dokploy", ...CONNECT }));

  const app = await db.execute(
    "select data_copy_error from apps where id = 'prj_web'",
  );
  assert.match(
    String(app.rows[0].data_copy_error),
    /was not copied: Dokploy did not say/,
  );
  const said = await db.execute(
    `select message from migration_run_items where run_id = '${runId}' and outcome = 'failed'`,
  );
  assert.match(
    said.rows.map((r) => String(r.message)).join(" | "),
    /Dokploy did not say what storage it uses/,
  );
});
