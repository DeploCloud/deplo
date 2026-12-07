import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { seedRun } from "../backup-test-helpers";
import { asUser1, seedBase } from "./backups-test-helpers";
import { listBackupRuns } from "./run-listing";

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

beforeEach(() => seedBase(db, pg));

test("backup runs page newest first, and without a limit come back whole", async () => {
  await asUser1(async () => {
    for (const n of [1, 2, 3])
      await seedRun(db, {
        id: `brun_${n}`,
        destinationId: "s3_1",
        targetKind: "app",
        appId: "prj_1",
        startedAt: `2026-01-0${n}T00:00:00.000Z`,
      });
    const ids = async (page: { limit?: number; offset?: number }) =>
      (await listBackupRuns({ appId: "prj_1", ...page })).map((r) => r.id);
    assert.deepEqual(await ids({}), ["brun_3", "brun_2", "brun_1"]);
    assert.deepEqual(await ids({ limit: 2 }), ["brun_3", "brun_2"]);
    assert.deepEqual(await ids({ limit: 2, offset: 2 }), ["brun_1"]);
  });
});
