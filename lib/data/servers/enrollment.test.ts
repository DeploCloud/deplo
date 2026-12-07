import { test, before, after } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { runWithIdentity } from "../../auth/request-context";
import { seedIdentity, TEAM_A, USER_1 } from "../identity-test-helpers";
import { addServer, UNENCRYPTED_INSTALL } from "./enrollment";

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  await seedIdentity(db);
  process.env.DEPLO_PUBLIC_URL = "http://deplo.acme.com";
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

const asOwner = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

test("addServer on an http Deplo needs the admin to accept the clear install", async () => {
  await assert.rejects(
    asOwner(() => addServer({ name: "eu-1" })),
    (e: Error) => e.message === UNENCRYPTED_INSTALL,
  );
  const added = await asOwner(() =>
    addServer({ name: "eu-1", acceptUnencrypted: true }),
  );
  assert.match(
    added.installCommand,
    /^curl -fsSL 'http:\/\/deplo\.acme\.com\//,
  );
});
