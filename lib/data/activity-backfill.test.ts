import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { runWithIdentity } from "../auth/request-context";
import { seedIdentity, TEAM_A, USER_1 } from "./identity-test-helpers";
import { TRUNCATE_INFRA, seedActivity } from "./infra-test-helpers";
import { backfillActivityKeys } from "./activity-backfill";
import { seedApp, seedServer } from "./app-graph-test-helpers";
import { listActivity, localizeActivity } from "./activity";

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
    truncate table users, teams restart identity cascade;
    delete from instance_settings;`);
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
});

test("an old English entry gets its key and reads in Italian; a stranger stays as written", async () => {
  await seedServer(db);
  await seedApp(db, { id: "web" });
  await seedActivity(db, {
    id: "act_1",
    teamId: TEAM_A,
    message: "Deleted 3 apps",
  });
  await seedActivity(db, {
    id: "act_2",
    teamId: TEAM_A,
    message: "Created app web",
  });
  await seedActivity(db, {
    id: "act_3",
    teamId: TEAM_A,
    message: "Did something long ago",
  });

  await seedActivity(db, {
    id: "act_4",
    teamId: TEAM_A,
    type: "server",
    message: "Started the update of Deplo to commit ed00e26",
  });

  assert.equal(await backfillActivityKeys(), 2);
  assert.equal(await backfillActivityKeys(), 0, "same catalog: nothing to do");

  const rows = await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    listActivity(),
  );
  const it = new Map(
    rows.map((r) => [r.id, localizeActivity(r, "it").message]),
  );
  assert.equal(it.get("act_1"), "Eliminate 3 App");
  assert.equal(it.get("act_2"), "Creata l'App web");
  assert.equal(it.get("act_3"), "Did something long ago");
  assert.equal(
    it.get("act_4"),
    "Started the update of Deplo to commit ed00e26",
    "not an App the team has, so not 'Started {app}'",
  );
  const created = rows.find((r) => r.id === "act_2")!;
  assert.deepEqual(created.params, { app: "web" });
});
