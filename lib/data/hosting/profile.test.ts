import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import { seedIdentity, TRUNCATE_IDENTITY } from "../identity-test-helpers";
import { instanceProfile, writeProfileAtBoot } from "./profile";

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
  delete (globalThis as Record<symbol, unknown>)[
    Symbol.for("deplo.instance-profile")
  ];
  await pg.exec(`${TRUNCATE_IDENTITY}; truncate table instance_settings`);
});

const settings = async () => (await db.select().from(instanceSettings))[0];

test("hosting only on an empty instance with DEPLO_PROFILE=hosting", async () => {
  assert.equal(await writeProfileAtBoot("hosting"), "hosting");
  assert.equal(await instanceProfile(), "hosting");
});

test("an instance with a user stays standard", async () => {
  await seedIdentity(db);
  assert.equal(await writeProfileAtBoot("hosting"), "standard");
  assert.equal(await instanceProfile(), "standard");
  assert.equal((await settings()).experimentalFeaturesEnabled, false);
});

test("a written profile never changes", async () => {
  assert.equal(await writeProfileAtBoot(undefined), "standard");
  assert.equal(await writeProfileAtBoot("hosting"), "standard");
  assert.equal((await settings()).profile, "standard");
});

test("hosting turns experimental features on at boot", async () => {
  await writeProfileAtBoot("hosting");
  assert.equal((await settings()).experimentalFeaturesEnabled, true);
});
