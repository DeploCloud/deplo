import { after, before, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

process.env.DEPLO_DATA_DIR = mkdtempSync(join(tmpdir(), "deplo-pg-"));

import {
  installOf,
  seedUpdate,
} from "../data/app-store/app-store-test-helpers";
import {
  asOwner,
  compose,
  config,
  hurry,
  seedNotes,
  type Box,
} from "../data/app-store/box-test-helpers";
import { setStoreAppAutoUpdate } from "../data/app-store/settings";
import { TEAM_A } from "../data/identity-test-helpers";
import { __resetHostTimezoneForTest } from "../data/updates/auto";
import { __resetTestDb, __setTestDb } from "../db/client";
import {
  appStoreInstalls,
  appStoreUpdates,
} from "../db/schema/control-plane/app-store";
import { apps } from "../db/schema/control-plane/apps";
import { teams } from "../db/schema/control-plane/identity";
import { deploUpdateLog } from "../db/schema/control-plane/instance";
import { makeTestDb, type TestDb } from "../db/test-harness";
import { __resetQueueForTest } from "../deploy/deploy-queue";
import { __setAgentConnectorForTest } from "../infra/agent-client/connect";
import { __resetLocalLeases } from "../scheduler/lease";
import type { fakeCatalog } from "../templates/release-test-helpers";
import { runAppStoreTick } from "./scheduler";

let db: TestDb;
let pg: PGlite;
let catalog: ReturnType<typeof fakeCatalog>;
let box: Box;
let appId: string;

const DAY = 24 * 60 * 60_000;
const at = (hour: number) => () => {
  const d = new Date();
  d.setUTCHours(hour, 10, 0, 0);
  return d;
};
// Deplo's own hours start at 2 in the morning.
const night = () => runAppStoreTick(at(2));
const release = async () => (await installOf(db, appId)).release;
const again = () => db.delete(appStoreUpdates);

before(async () => {
  hurry();
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});
after(async () => {
  __setAgentConnectorForTest();
  __resetQueueForTest();
  __resetHostTimezoneForTest();
  __resetTestDb();
  await pg.close();
});
beforeEach(async () => {
  mock.method(console, "warn", () => {});
  __resetLocalLeases();
  __resetHostTimezoneForTest(null);
  ({ catalog, box, appId } = await seedNotes(db, pg));
});
const publish = (over: object = {}) =>
  catalog.put(2, { compose: compose("2"), config: config("dark"), ...over });
const refused = async (what: string) => {
  await night();
  assert.equal(await release(), 1, what);
  assert.equal(box.calls.includes("stop"), false, what);
};

test("an App is updated at night, in the hours Deplo updates itself in", async () => {
  publish();
  await runAppStoreTick(at(13));
  assert.equal(await release(), 1);
  assert.deepEqual(box.calls, []);
  await night();
  assert.equal(await release(), 2);
  const [u] = await db.select().from(appStoreUpdates);
  assert.equal(u!.automatic, true);
  assert.equal(u!.createdByUserId, null);
});

test("what must not be updated by itself is not", async () => {
  publish();
  await asOwner(() => setStoreAppAutoUpdate(appId, false));
  await refused("switched off");
  await asOwner(() => setStoreAppAutoUpdate(appId, true));

  const status = (status: string) =>
    db.update(apps).set({ status }).where(eq(apps.id, appId));
  await status("idle");
  await refused("stopped");
  await status("active");

  const held = (heldRelease: number | null) =>
    db.update(appStoreInstalls).set({ heldRelease });
  await held(2);
  await refused("failed or undone before");
  await held(null);

  const suspended = (suspendedAt: string | null) =>
    db.update(teams).set({ suspendedAt }).where(eq(teams.id, TEAM_A));
  await suspended(new Date().toISOString());
  await refused("suspended");
  await suspended(null);

  await db.insert(deploUpdateLog).values({
    id: "u",
    trigger: "manual",
    outcome: "running",
    fromVersion: "1",
    toVersion: "2",
    at: new Date().toISOString(),
  });
  await refused("Deplo is about to restart");
  await db.delete(deploUpdateLog);

  await night();
  assert.equal(await release(), 2, "nothing is in the way any more");
});

test("a release that asks its owner something waits for them", async () => {
  publish({ auto: false });
  await refused("asks first");
});

test("a release is out for three days first, unless it fixes a flaw", async () => {
  const publishedAt = new Date(Date.now() - 2 * DAY).toISOString();
  publish({ publishedAt });
  await refused("two days old");
  catalog.put(3, {
    compose: compose("3"),
    config: config("dark"),
    publishedAt,
    security: true,
  });
  await night();
  assert.equal(await release(), 3);
});

test("an update that failed is not tried again the same night", async () => {
  publish();
  box.freeBytes = 100;
  await night();
  assert.equal((await db.select().from(appStoreUpdates)).length, 1);
  box.freeBytes = 900;
  await night();
  assert.equal(await release(), 1);
  await again();
  await night();
  assert.equal(await release(), 2);
});

test("a copy is deleted after 7 days, unless its data is still to be put back", async () => {
  const done = (id: string, days: number, over: object = {}) => {
    box.copies.set(`store-updates/${id}`, { yaml: "", data: "", sha256: "" });
    return seedUpdate(db, appId, {
      id,
      status: "done",
      phase: null,
      objectKey: `store-updates/${id}`,
      finishedAt: new Date(Date.now() - days * DAY).toISOString(),
      ...over,
    });
  };
  await done("old", 9);
  await done("recent", 5);
  await done("unfinished", 30, { status: "failed", phase: "restoring" });
  box.at.delete = () => {
    throw new Error("disk");
  };
  await runAppStoreTick(at(13));
  assert.equal(box.copies.size, 3);
  box.at = {};
  await runAppStoreTick(at(13));
  assert.deepEqual(
    [...box.copies.keys()],
    ["store-updates/recent", "store-updates/unfinished"],
  );
  const [old] = await db
    .select()
    .from(appStoreUpdates)
    .where(eq(appStoreUpdates.id, "old"));
  assert.ok(old!.archiveDeletedAt);
});
