import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { seedIdentity, TEAM_A, USER_1 } from "./identity-test-helpers";
import { TRUNCATE_INFRA } from "./infra-test-helpers";
import { seedApp, seedServer } from "./app-graph-test-helpers";
import { neighboursLostByMove } from "./reachability";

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
  await pg.exec(`${TRUNCATE_INFRA}
    truncate table users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  await seedServer(db);
});

test("a single-image neighbour the app reaches by name is lost on a move", async () => {
  await seedApp(db, {
    id: "web",
    compose:
      "services:\n  web:\n    environment:\n      API: http://deplo-api:3000\n",
  });
  await seedApp(db, { id: "api" });
  await seedApp(db, { id: "unused" });

  const lost = await neighboursLostByMove("web", {
    teamId: TEAM_A,
    environmentId: "environ_other",
  });

  assert.deepEqual(lost, [{ name: "deplo-api", kind: "app" }]);
});
