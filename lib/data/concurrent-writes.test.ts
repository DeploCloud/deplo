import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import {
  folders as foldersTable,
  projects as projectsTable,
} from "../db/schema/control-plane/projects";
import { envVars as envVarsTable } from "../db/schema/control-plane/env-vars";
import { runWithIdentity } from "../auth/request-context";
import { seedIdentity, TEAM_A, USER_1 } from "./identity-test-helpers";
import {
  seedApp,
  seedServer,
  TRUNCATE_PROJECT_GRAPH,
} from "./app-graph-test-helpers";
import { addBasicAuthUser } from "./basic-auth";
import { addDomain } from "./domains/crud";
import {
  __resetDnsResolve4ForTest,
  __setDnsResolve4ForTest,
} from "./domains/dns-check";
import { renameEnv, upsertEnv } from "./env";
import { createEnvironment } from "./environments";
import { moveFolder } from "./folders";
import { saveSharedVar } from "./shared-vars/authoring";

process.env.DEPLO_SECRET = "test-secret-for-concurrent-writes-aaaaaaaa";

let db: TestDb;
let pg: PGlite;
const T0 = "2026-01-01T00:00:00.000Z";
const APP = "app_a";
const SERVER_IP = "10.0.0.1";

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetDnsResolve4ForTest();
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table environments, projects, activities, membership_capabilities,
    memberships, users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  await seedServer(db);
  await seedApp(db, { id: APP, slug: "alpha", teamId: TEAM_A });
  await db.insert(projectsTable).values({
    id: "prc_1",
    teamId: TEAM_A,
    name: "Shop",
    slug: "shop",
    createdAt: T0,
    updatedAt: T0,
  });
  __setDnsResolve4ForTest(async () => [SERVER_IP]);
});

const asUser = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

async function secondIsTold(
  run: (n: number) => Promise<unknown>,
  told: RegExp,
): Promise<void> {
  const results = await asUser(() => Promise.allSettled([run(0), run(1)]));
  const refused = results.filter((r) => r.status === "rejected");
  assert.equal(refused.length, 1);
  assert.match(String(refused[0]!.reason.message), told);
}

test("two people adding the same credential: the second is told it exists", () =>
  secondIsTold(
    () => addBasicAuthUser(APP, "alice", "Correct-horse-9-battery"),
    /already exists/,
  ));

test("two people adding the same domain, however it is typed", () =>
  secondIsTold(
    (n) =>
      addDomain(APP, ["shop.example.io", "https://shop.example.io/"][n]!, {}),
    /already/,
  ));

test("two people adding the same environment", () =>
  secondIsTold(() => createEnvironment("prc_1", "QA"), /already/));

test("two people adding the same shared variable", () =>
  secondIsTold(
    (n) =>
      saveSharedVar({
        key: "TOKEN",
        value: `v${n}`,
        type: "plain",
        teamWide: true,
        environmentIds: [],
        projectIds: [],
      }),
    /already/,
  ));

test("two variables renamed to one name", async () => {
  await asUser(() =>
    upsertEnv({ appId: APP, key: "A", value: "1", type: "plain" }),
  );
  await asUser(() =>
    upsertEnv({ appId: APP, key: "B", value: "2", type: "plain" }),
  );
  const ids = (await db.select().from(envVarsTable)).map((r) => r.id);
  await secondIsTold((n) => renameEnv(ids[n]!, "C"), /already/);
});

test("two folders moved into each other never form a cycle", async () => {
  await db.insert(foldersTable).values(
    ["fld_a", "fld_b"].map((id) => ({
      id,
      teamId: TEAM_A,
      name: id,
      createdAt: T0,
      updatedAt: T0,
    })),
  );
  await secondIsTold(
    (n) =>
      n === 0 ? moveFolder("fld_a", "fld_b") : moveFolder("fld_b", "fld_a"),
    /itself|subfolder/i,
  );
  const rows = await db.select().from(foldersTable);
  assert.equal(rows.filter((r) => r.parentId).length, 1);
});
