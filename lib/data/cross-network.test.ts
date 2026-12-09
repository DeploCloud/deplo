import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { seedIdentity, TEAM_A, USER_1 } from "./identity-test-helpers";
import { seedApp, seedServer, SERVER_1 } from "./app-graph-test-helpers";
import { neighboursForApp } from "./cross-network";

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  await seedServer(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

test("a neighbour's service on a sealed network of its own is nobody's neighbour", async () => {
  await seedApp(db, { id: "prj_me", slug: "me" });
  await seedApp(db, {
    id: "prj_other",
    slug: "other",
    source: "compose",
    compose: `services:
  api:
    image: nginx
  worker:
    image: nginx
    networks: [sealed]
networks:
  sealed:
    internal: true
`,
  });

  const names = (
    await neighboursForApp({ id: "prj_me", serverId: SERVER_1, teamId: TEAM_A })
  ).map((n) => n.name);
  assert.ok(names.includes("api"));
  assert.ok(!names.includes("worker"), names.join(", "));
});
