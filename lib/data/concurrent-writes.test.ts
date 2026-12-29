import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import {
  folders as foldersTable,
  projects as projectsTable,
} from "../db/schema/control-plane/projects";
import { domains as domainsTable } from "../db/schema/control-plane/domains";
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
  sweepDomainDns,
  verifyDomain,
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

const insertDomain = (status: "pending" | "valid") =>
  db.insert(domainsTable).values({
    id: "dom_1",
    appId: APP,
    name: "old.example.io",
    status,
    isPrimary: false,
    ssl: status === "valid",
    createdAt: T0,
  });

const renameWhileAsked = (answer: string[]) =>
  __setDnsResolve4ForTest(async () => {
    await db
      .update(domainsTable)
      .set({ name: "new.example.io" })
      .where(eq(domainsTable.id, "dom_1"));
    return answer;
  });

test("a check answered after a rename says nothing about the new name", async () => {
  await insertDomain("pending");
  renameWhileAsked([SERVER_IP]);
  const seen = await asUser(() => verifyDomain("dom_1"));
  assert.equal(seen.name, "new.example.io");
  assert.equal(seen.statusChanged, false);
  const [row] = await db.select().from(domainsTable);
  assert.deepEqual([row!.status, row!.ssl], ["pending", false]);
});

test("the sweep leaves a domain renamed under it alone", async () => {
  await insertDomain("valid");
  renameWhileAsked(["203.0.113.9"]);
  await sweepDomainDns();
  const [row] = await db.select().from(domainsTable);
  assert.equal(row!.status, "valid");
});
