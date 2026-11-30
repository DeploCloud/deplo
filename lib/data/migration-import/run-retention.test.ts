import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import {
  migrationRunItems,
  migrationRuns,
} from "../../db/schema/control-plane/migration";
import {
  seedIdentity,
  TEAM_A,
  TRUNCATE_IDENTITY,
} from "../identity-test-helpers";
import { sweepOldMigrationRuns } from "./run-retention";

let db: TestDb;
let pg: PGlite;

const NOW = new Date("2026-11-30T12:00:00.000Z");

function run(
  id: string,
  status: string,
  startedAt: string,
  finishedAt: string | null,
) {
  return {
    id,
    teamId: TEAM_A,
    sourceUrl: "https://panel.acme.com",
    actor: "Ada",
    status,
    created: 1,
    skipped: 0,
    failed: 0,
    manual: 0,
    startedAt,
    finishedAt,
  };
}

describe("migration history retention", () => {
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
      `truncate table migration_runs cascade; ${TRUNCATE_IDENTITY}`,
    );
    await seedIdentity(db);
  });

  it("deletes a run finished more than 90 days ago, with its report", async () => {
    await db
      .insert(migrationRuns)
      .values([
        run(
          "mrun_old",
          "done",
          "2026-08-01T00:00:00.000Z",
          "2026-08-01T01:00:00.000Z",
        ),
        run(
          "mrun_recent",
          "done",
          "2026-09-10T00:00:00.000Z",
          "2026-09-10T01:00:00.000Z",
        ),
      ]);
    await db.insert(migrationRunItems).values({
      id: "mitem_1",
      runId: "mrun_old",
      path: "web",
      sourceKind: "application",
      sourceName: "web",
      outcome: "created",
    });
    await sweepOldMigrationRuns(NOW);
    const left = await db.select({ id: migrationRuns.id }).from(migrationRuns);
    assert.deepEqual(
      left.map((r) => r.id),
      ["mrun_recent"],
    );
    assert.equal((await db.select().from(migrationRunItems)).length, 0);
  });

  it("never deletes a run still going, however old", async () => {
    await db
      .insert(migrationRuns)
      .values([
        run("mrun_running", "running", "2026-01-01T00:00:00.000Z", null),
        run("mrun_stuck", "failed", "2026-01-01T00:00:00.000Z", null),
      ]);
    await sweepOldMigrationRuns(NOW);
    const left = await db.select({ id: migrationRuns.id }).from(migrationRuns);
    assert.deepEqual(
      left.map((r) => r.id),
      ["mrun_running"],
    );
  });
});
