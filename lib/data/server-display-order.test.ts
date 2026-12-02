import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { runWithIdentity } from "../auth/request-context";
import { seedIdentity, TEAM_A, USER_1 } from "./identity-test-helpers";
import { TRUNCATE_PROJECT_GRAPH } from "./app-graph-test-helpers";
import { addServer } from "./servers/enrollment";
import { displayPositions, reorderServers } from "./servers/display-order";

let db: TestDb;
let pg: PGlite;
const MEMBER = "user_member";

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table activities, registration_links, membership_capabilities, memberships, users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: MEMBER, teamId: TEAM_A, role: "member", isInstanceAdmin: false },
    ],
  });
});

const asOwner = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);
const asMember = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: MEMBER, teamId: TEAM_A }, fn);

async function threeServers() {
  const ids: string[] = [];
  for (const [i, name] of ["a", "b", "c"].entries())
    ids.push((await asOwner(() => addServer({ name }))).server.id);
  return ids;
}

const serverOrder = async () =>
  [...(await asOwner(() => displayPositions())).servers.entries()]
    .sort((x, y) => x[1] - y[1])
    .map(([id]) => id);

test("the order an admin sets is saved for everyone, and the servers left out follow it", async () => {
  const [a, b, c] = await threeServers();
  assert.equal((await serverOrder()).length, 0);
  await asOwner(() => reorderServers([c, a]));
  assert.deepEqual(await serverOrder(), [c, a, b]);
  await asOwner(() => reorderServers([b]));
  assert.deepEqual(await serverOrder(), [b, c, a]);
});

test("an id that is not a server, or one given twice, changes nothing else", async () => {
  const [a, b, c] = await threeServers();
  await asOwner(() => reorderServers([b, "srv_gone", b, a]));
  assert.deepEqual(await serverOrder(), [b, a, c]);
});

test("only an instance admin reorders servers", async () => {
  const [a] = await threeServers();
  await assert.rejects(() => asMember(() => reorderServers([a])));
  assert.equal((await serverOrder()).length, 0);
});
