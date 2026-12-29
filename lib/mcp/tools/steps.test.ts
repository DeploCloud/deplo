import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import {
  seedIdentity,
  TEAM_A,
  TEAM_B,
  TRUNCATE_IDENTITY,
  USER_1,
} from "../../data/identity-test-helpers";
import {
  seedApp,
  seedServer,
  TRUNCATE_PROJECT_GRAPH,
} from "../../data/app-graph-test-helpers";
import { seedDatabase } from "../../data/backup-test-helpers";
import { runWithIdentity } from "../../auth/request-context";
import { getAppById } from "../../data/apps/listing";
import { runTool } from "../run-tool-test-helpers";

let db: TestDb;
let pg: PGlite;

const VIEWER = "user_viewer";
const ME = { userId: USER_1, teamId: TEAM_A };

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH} truncate table databases cascade;`);
  await pg.exec(TRUNCATE_IDENTITY);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: VIEWER, teamId: TEAM_A, role: "member", capabilities: ["view"] },
    ],
  });
  await seedServer(db);
  await seedApp(db, { id: "prj_web", slug: "web" });
  await seedApp(db, { id: "prj_theirs", slug: "theirs", teamId: TEAM_B });
  await seedDatabase(db, { id: "db_main", name: "main" });
});

async function app(id = "prj_web") {
  const found = await runWithIdentity(ME, () => getAppById(id));
  assert.ok(found, `${id} is gone`);
  return found;
}

async function databaseRow(id: string) {
  const rows = await pg.query<{
    name: string;
    version: string;
    exposed_publicly: boolean;
  }>(`select name, version, exposed_publicly from databases where id = $1`, [
    id,
  ]);
  return rows.rows[0];
}

test("update_app_settings changes several settings at once and leaves the rest", async () => {
  const before = await app();
  const { data, error } = await runTool(ME, "update_app_settings", {
    appId: "prj_web",
    name: "Storefront",
    autoDeploy: false,
    rollbackKeep: 7,
    consoleEnabled: true,
    deployHookEnabled: false,
    resources: { memoryMb: 512 },
  });
  assert.equal(error, undefined, error ?? "");
  const result = data as { changed: string[]; name: string };
  assert.deepEqual(result.changed, ["name", "resources", "settings"]);
  assert.equal(result.name, "Storefront");

  const after = await app();
  assert.equal(after.name, "Storefront");
  assert.equal(after.slug, before.slug, "a rename keeps the slug");
  assert.equal(after.autoDeploy, false);
  assert.equal(after.rollbackKeep, 7);
  assert.equal(after.consoleEnabled, true);
  assert.equal(after.deployHookEnabled, false);
  assert.equal(after.resources?.memoryMb, 512);
  assert.equal(after.stickySessions, before.stickySessions, "untouched");
  assert.equal(after.replicas, before.replicas, "untouched");
});

test("a refused step names what had already changed and what was not tried", async () => {
  const { error } = await runTool(ME, "update_app_settings", {
    appId: "prj_web",
    name: "Renamed",
    buildServerId: "srv_nope",
    consoleEnabled: true,
  });
  assert.match(String(error), /^Changed name, then settings was refused: /);
  const after = await app();
  assert.equal(after.name, "Renamed", "what changed before stays changed");
  assert.equal(after.consoleEnabled, false, "nothing after the refusal ran");
});

test("a call that changes nothing is refused and touches nothing", async () => {
  const { error } = await runTool(ME, "update_app_settings", {
    appId: "prj_web",
  });
  assert.match(String(error), /Pass at least one setting to change/);
});

test("a lone buildFallback changes only the fallback, not the build server", async () => {
  const pinned = await runTool(ME, "update_app_settings", {
    appId: "prj_web",
    buildServerId: (await app()).serverId,
    buildFallback: true,
  });
  assert.equal(pinned.error, undefined, pinned.error ?? "");
  const before = await app();
  assert.ok(before.buildServerId, "a build server is pinned");
  const { error } = await runTool(ME, "update_app_settings", {
    appId: "prj_web",
    buildFallback: false,
  });
  assert.equal(error, undefined, error ?? "");
  const after = await app();
  assert.equal(after.buildFallback, false);
  assert.equal(after.buildServerId, before.buildServerId);
});

test("a member without configure_apps changes nothing", async () => {
  const { error } = await runTool(
    { userId: VIEWER, teamId: TEAM_A },
    "update_app_settings",
    { appId: "prj_web", name: "Hijacked" },
  );
  assert.match(String(error), /^name was refused: /);
  assert.equal((await app()).name, "prj_web");
});

test("an app in another team is refused, never renamed", async () => {
  const { error } = await runTool(ME, "update_app_settings", {
    appId: "prj_theirs",
    name: "Hijacked",
  });
  assert.match(String(error), /^name was refused: /);
  const rows = await pg.query<{ name: string }>(
    `select name from apps where id = 'prj_theirs'`,
  );
  assert.equal(rows.rows[0].name, "prj_theirs");
});

test("update_database renames and pins a version in one call", async () => {
  const { data, error } = await runTool(ME, "update_database", {
    databaseId: "db_main",
    name: "primary",
    version: "16.4",
  });
  assert.equal(error, undefined, error ?? "");
  assert.deepEqual((data as { changed: string[] }).changed, ["name", "image"]);
  const row = await databaseRow("db_main");
  assert.equal(row.name, "primary");
  assert.equal(row.version, "16.4");
});

test("a port alone on a private database is refused, not silently dropped", async () => {
  const { error } = await runTool(ME, "update_database", {
    databaseId: "db_main",
    name: "primary",
    exposedPort: 15432,
  });
  assert.match(String(error), /pass exposedPublicly: true with exposedPort/);
  const row = await databaseRow("db_main");
  assert.equal(row.name, "main", "the refusal came before any step");
  assert.equal(row.exposed_publicly, false);
});

test("update_database refuses a call that changes nothing", async () => {
  const { error } = await runTool(ME, "update_database", {
    databaseId: "db_main",
  });
  assert.match(String(error), /Pass at least one setting to change/);
});

test("a database in another team is not found by update_database", async () => {
  await seedDatabase(db, { id: "db_theirs", name: "theirs", teamId: TEAM_B });
  const { error } = await runTool(ME, "update_database", {
    databaseId: "db_theirs",
    serverId: "srv_1",
  });
  assert.ok(error, "a move of another team's database must fail");
  assert.equal((await databaseRow("db_theirs")).name, "theirs");
});
