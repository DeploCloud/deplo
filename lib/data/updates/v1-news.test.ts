import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { users } from "../../db/schema/control-plane/identity";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import { runWithIdentity } from "../../auth/request-context";
import {
  DEFAULT_BRAND,
  __resetBrandForTest,
  setCurrentBrand,
} from "../../branding/current";
import { seedIdentity, TEAM_A, USER_1 } from "../identity-test-helpers";
import { announcesV1, markV1NewsSeen, showV1News } from "./v1-news";

let db: TestDb;
let pg: PGlite;

const USER_2 = "user_2";
const as = <T>(userId: string, fn: () => Promise<T>) =>
  runWithIdentity({ userId, teamId: TEAM_A }, fn);
const shows = (userId: string, version = "1.0.0") =>
  as(userId, () => showV1News(version));

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetBrandForTest();
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  __resetBrandForTest();
  await pg.exec(
    `truncate table session, account, memberships, users, teams, instance_settings restart identity cascade;`,
  );
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: USER_2, teamId: TEAM_A, role: "member" },
    ],
  });
});

// What the migration runs on an instance that already has people.
const update = () =>
  pg.exec(
    readFileSync("lib/db/migrations/0361_v1_seen.sql", "utf8")
      .split("--> statement-breakpoint")
      .at(-1)!,
  );

test("an account made after the update never sees it", async () => {
  assert.equal(await shows(USER_1), false);
});

test("who was here before sees it once, each on their own", async () => {
  await update();
  assert.equal(await shows(USER_1), true);
  await as(USER_1, markV1NewsSeen);
  assert.equal(await shows(USER_1), false);
  // The sidebar card outlives the modal: it has its own dismiss.
  assert.equal(await announcesV1("1.0.0"), true);
  assert.equal(await shows(USER_2), true);
});

test("only 1.0.0 announces itself, not a candidate nor a later version", async () => {
  await update();
  for (const v of ["0.9.2", "1.0.0-rc.13", "1.0.1", "1.1.0", "2.0.0"])
    assert.equal(await shows(USER_1, v), false, v);
  assert.equal(await shows(USER_1, "1.0.0"), true);
});

test("a white-labelled instance keeps quiet", async () => {
  await update();
  setCurrentBrand({ ...DEFAULT_BRAND, name: "Acme" });
  assert.equal(await shows(USER_1), false);
  assert.equal(await announcesV1("1.0.0"), false);
});

test("an instance with Origin keeps quiet", async () => {
  await update();
  await db.insert(instanceSettings).values({
    id: "default",
    profile: "origin",
    updatedAt: new Date().toISOString(),
  });
  assert.equal(await shows(USER_1), false);
});

test("the column defaults to seen", async () => {
  const [row] = await db
    .select({ seen: users.v1Seen })
    .from(users)
    .where(eq(users.id, USER_1));
  assert.equal(row?.seen, true);
});
