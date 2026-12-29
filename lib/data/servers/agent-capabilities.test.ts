import { test, before, after } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { __resetTestDb, __setTestDb } from "../../db/client";
import { serverAgentCapabilities } from "../../db/schema/control-plane/servers";
import { makeTestDb, type TestDb } from "../../db/test-harness";
import { seedServer } from "../app-graph-test-helpers";
import { recordAgentHello } from "./agent-capabilities";

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  await seedServer(db, "srv_1", { provisioned: true });
});
after(async () => {
  __resetTestDb();
  await pg.close();
});

test("several Hello at once from a new server write its capabilities once", async (t) => {
  const writes = t.mock.method(db, "transaction");
  await Promise.all(
    [1, 2, 3].map(() => recordAgentHello("srv_1", "0.6.3", ["b", "a"])),
  );
  assert.equal(writes.mock.callCount(), 1);
  assert.equal(await db.$count(serverAgentCapabilities), 2);
});
