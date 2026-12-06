import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { apps as appsTable } from "../db/schema/control-plane/apps";
import { seedIdentity, TEAM_A, USER_1 } from "./identity-test-helpers";
import { seedServer, seedApp, SERVER_1 } from "./app-graph-test-helpers";
import { markDataCopyFailed } from "./data-copy";

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  await seedIdentity(db, { users: [{ id: USER_1, teamId: TEAM_A }] });
  await seedServer(db, SERVER_1);
  await seedApp(db, { id: "prj_web" });
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

// A database whose next `n` updates fail, like a pool that is exhausted for a moment.
function failingUpdates(n: number): TestDb {
  return new Proxy(db as object, {
    get(target, prop, receiver) {
      if (prop === "update" && n > 0) {
        n--;
        throw new Error("pool exhausted");
      }
      return Reflect.get(target, prop, receiver);
    },
  }) as TestDb;
}

// The flag is what refuses a deploy on empty storage: losing it must never pass in silence.
test("the not-copied flag is written again once, then its failure is an error", async () => {
  const flag = async () =>
    (
      await db
        .select({ e: appsTable.dataCopyError })
        .from(appsTable)
        .where(eq(appsTable.id, "prj_web"))
    )[0].e;
  try {
    __setTestDb(failingUpdates(1));
    await markDataCopyFailed({ kind: "app", id: "prj_web" }, "lost");
    assert.equal(await flag(), "lost");

    __setTestDb(failingUpdates(2));
    await assert.rejects(
      markDataCopyFailed({ kind: "app", id: "prj_web" }, "again"),
      /pool exhausted/,
    );
  } finally {
    __setTestDb(db);
  }
});
