import { after, before, test } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { runWithIdentity } from "../../auth/request-context";
import { __resetTestDb, __setTestDb } from "../../db/client";
import { makeTestDb, type TestDb } from "../../db/test-harness";
import { seedInstall } from "../app-store/app-store-test-helpers";
import { seedApp, seedServer } from "../app-graph-test-helpers";
import { getBreadcrumbGraph } from "../breadcrumb";
import { seedIdentity, TEAM_A, USER_1 } from "../identity-test-helpers";
import { listApps } from "./listing";

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  await seedIdentity(db);
  await seedServer(db);
  await seedApp(db, { id: "prj_notes", teamId: TEAM_A });
  await seedApp(db, { id: "prj_own", teamId: TEAM_A });
  await seedInstall(db, "prj_notes");
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

const asOwner = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

test("every page learns from the App itself that the App Store keeps it updated", async () => {
  const managed = Object.fromEntries(
    (await asOwner(listApps)).map((a) => [a.id, a.storeManaged]),
  );
  assert.deepEqual(managed, { prj_notes: true, prj_own: false });
});

test("only an App the App Store keeps updated offers its Updates page in the search", async () => {
  const { apps } = await asOwner(getBreadcrumbGraph);
  assert.deepEqual(
    Object.fromEntries(apps.map((a) => [a.id, a.features?.updates])),
    { prj_notes: true, prj_own: false },
  );
});
