import { test, before, after, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { runWithIdentity } from "../../auth/request-context";
import { activities } from "../../db/schema/control-plane/activity";
import {
  seedIdentity,
  TRUNCATE_IDENTITY,
  TEAM_A,
} from "../identity-test-helpers";
import { userError } from "../../i18n/user-error";
import type { BetaFeatureDef } from "./catalog";
import {
  betaFeatureOn,
  listBetaFeatures,
  requireBetaFeature,
  setBetaFeature,
} from "./settings";

const ADMIN = "admin1";
const MEMBER = "member2";
let inUse = 0;
// Two real columns stand in for the switches of two features.
const CATALOG: BetaFeatureDef[] = [
  {
    key: "extensions",
    label: "Extensions",
    description: "Install extensions.",
    column: "extensionsEnabled",
    usage: async () => ({
      inUse,
      lockedOn: inUse ? userError("instance.extensions.betaInUse") : null,
    }),
  },
  {
    key: "crons",
    label: "Cron jobs",
    description: "Run a command on a schedule.",
    column: "devMode",
  },
];

const asUser = <T>(userId: string, fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId, teamId: TEAM_A }, fn);

describe("beta features", () => {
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
    inUse = 0;
    await pg.exec(TRUNCATE_IDENTITY);
    await pg.exec("delete from instance_settings; delete from activities");
    await seedIdentity(db, {
      users: [
        { id: ADMIN, teamId: TEAM_A, role: "owner", isInstanceAdmin: true },
        { id: MEMBER, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
      ],
    });
  });

  const list = () => asUser(ADMIN, () => listBetaFeatures(CATALOG));
  const set = (key: string, on: boolean, as = ADMIN) =>
    asUser(as, () => setBetaFeature(key, on, CATALOG));
  const on = async () =>
    (await list()).filter((f) => f.enabled).map((f) => f.key);

  test("every beta feature starts off, with nothing using it", async () => {
    assert.deepEqual(
      (await list()).map((f) => [f.key, f.enabled, f.inUse, f.lockedOn]),
      [
        ["extensions", false, 0, null],
        ["crons", false, 0, null],
      ],
    );
    assert.equal(await betaFeatureOn("extensions"), false);
  });

  test("each feature has a switch of its own, and each switch is in the activity", async () => {
    await set("crons", true);
    assert.deepEqual(await on(), ["crons"]);
    assert.equal(await betaFeatureOn("extensions"), false);
    await set("extensions", true);
    assert.equal(await betaFeatureOn("extensions"), true);
    await asUser(ADMIN, () => requireBetaFeature("extensions"));
    await set("crons", false);
    assert.deepEqual(await on(), ["extensions"]);
    const said = (await db.select().from(activities)).map((a) => a.message);
    assert.deepEqual(said.sort(), [
      "Turned off the beta feature Cron jobs",
      "Turned on the beta feature Cron jobs",
      "Turned on the beta feature Extensions",
    ]);
  });

  test("switching to the state it already has writes nothing", async () => {
    await set("crons", false);
    assert.equal((await db.select().from(activities)).length, 0);
  });

  test("a feature in use stays on, and holds no other one", async () => {
    await set("extensions", true);
    await set("crons", true);
    inUse = 1;
    await assert.rejects(set("extensions", false), /Uninstall every extension/);
    await set("crons", false);
    assert.deepEqual(await on(), ["extensions"]);
  });

  test("a gate names the feature that is off", async () => {
    await assert.rejects(
      asUser(ADMIN, () => requireBetaFeature("extensions")),
      /Extensions is a beta feature, and it is off/,
    );
  });

  test("only an instance admin reads or switches them, and only the ones there are", async () => {
    await assert.rejects(asUser(MEMBER, () => listBetaFeatures(CATALOG)));
    await assert.rejects(set("crons", true, MEMBER));
    await assert.rejects(set("nope", true), /no such beta feature/i);
    assert.deepEqual(await on(), []);
  });
});
