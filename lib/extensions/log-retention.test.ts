import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, truncateAll, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import {
  extensionDecisions,
  extensionInstallations,
  extensionRuns,
} from "../db/schema/control-plane/extensions";
import { __settleAlertsForTest } from "../notify/dispatch";
import { sweepExtensionLog } from "./log-retention";

const INSTALL = "ext_uptime";
const NOW = new Date("2026-12-24T12:00:00.000Z");
const OLD = "2026-12-01T00:00:00.000Z";
const NEW = "2026-12-23T00:00:00.000Z";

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
  await db.insert(extensionInstallations).values({
    id: INSTALL,
    slug: "uptime",
    version: "1.0.0",
    manifest: { slug: "uptime", version: "1.0.0" },
    installedAt: "2026-01-01T00:00:00.000Z",
  });
});

const run = (id: string, at: string, failure?: "crash") =>
  db.insert(extensionRuns).values({
    id,
    installationId: INSTALL,
    teamId: null,
    trigger: "cron",
    mainAction: "check",
    startedAt: at,
    failure: failure ?? null,
    error: failure ? "boom" : null,
  });
const decision = (
  id: string,
  runId: string,
  at: string,
  superficial: boolean,
) =>
  db.insert(extensionDecisions).values({
    id,
    runId,
    teamId: null,
    superficial,
    action: superficial ? "apps.read" : "apps.deploy",
    decision: "allow",
    createdAt: at,
  });
const ids = async () => ({
  runs: (await db.select().from(extensionRuns)).map((r) => r.id).sort(),
  decisions: (await db.select().from(extensionDecisions))
    .map((d) => d.id)
    .sort(),
});

test("superficial rows go after 14 days, important ones stay, and so does their run", async () => {
  await run("r_old", OLD);
  await decision("d_old_s", "r_old", OLD, true);
  await decision("d_old_i", "r_old", OLD, false);
  await run("r_new", NEW);
  await decision("d_new_s", "r_new", NEW, true);
  await sweepExtensionLog(NOW);
  assert.deepEqual(await ids(), {
    runs: ["r_new", "r_old"],
    decisions: ["d_new_s", "d_old_i"],
  });
});

test("a run left empty after 14 days goes, failed or not; a recent empty one stays", async () => {
  await run("r_old", OLD);
  await decision("d_old", "r_old", OLD, true);
  await run("r_failed", OLD, "crash");
  await run("r_new", NEW);
  await sweepExtensionLog(NOW);
  assert.deepEqual((await ids()).runs, ["r_new"]);
});

test("over the cap, superficial rows go even when recent; important ones never", async () => {
  await run("r", NEW);
  await decision("d_1", "r", "2026-12-20T00:00:00.000Z", true);
  await decision("d_2", "r", "2026-12-21T00:00:00.000Z", true);
  await decision("d_imp", "r", "2026-12-19T00:00:00.000Z", false);
  await sweepExtensionLog(NOW, 0);
  await __settleAlertsForTest();
  assert.deepEqual(await ids(), { runs: ["r"], decisions: ["d_imp"] });
});

test("under the cap, recent superficial rows stay", async () => {
  await run("r", NEW);
  await decision("d", "r", NEW, true);
  await sweepExtensionLog(NOW);
  assert.deepEqual((await ids()).decisions, ["d"]);
});
