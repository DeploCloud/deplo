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
import type { BetaFeatureDef } from "./catalog";
import {
  betaFeaturesOn,
  betaFeaturesState,
  requireBetaFeature,
  setBetaFeatures,
} from "./settings";

const ADMIN = "admin1";
const MEMBER = "member2";
let locked: string | null = null;
const CATALOG: BetaFeatureDef[] = [
  {
    key: "previews",
    label: "Pull requests",
    description: "Deploy every pull request to its own URL.",
    offConsequence: "New pull requests get no preview.",
    usage: async () => ({ usage: locked ? "2 apps" : null, lockedOn: locked }),
  },
  {
    key: "crons",
    label: "Cron jobs",
    description: "Run a command on a schedule.",
    offConsequence: "No cron job runs.",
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
    locked = null;
    await pg.exec(TRUNCATE_IDENTITY);
    await pg.exec("delete from instance_settings; delete from activities");
    await seedIdentity(db, {
      users: [
        { id: ADMIN, teamId: TEAM_A, role: "owner", isInstanceAdmin: true },
        { id: MEMBER, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
      ],
    });
  });

  test("beta features start off, listing each feature and nothing using it", async () => {
    const state = await asUser(ADMIN, () => betaFeaturesState(CATALOG));
    assert.equal(state.enabled, false);
    assert.deepEqual(
      state.features.map((f) => [f.key, f.usage, f.lockedOn]),
      [
        ["previews", null, null],
        ["crons", null, null],
      ],
    );
    assert.equal(
      state.features[0].offConsequence,
      "New pull requests get no preview.",
    );
    assert.equal(await betaFeaturesOn(), false);
  });

  test("one switch turns every feature on and off, and each switch is in the activity", async () => {
    await asUser(ADMIN, () => setBetaFeatures(true, CATALOG));
    assert.equal(await betaFeaturesOn(), true);
    await asUser(ADMIN, () => requireBetaFeature("crons", CATALOG));
    await asUser(ADMIN, () => requireBetaFeature("previews", CATALOG));
    await asUser(ADMIN, () => setBetaFeatures(false, CATALOG));
    assert.equal(await betaFeaturesOn(), false);
    const said = (await db.select().from(activities)).map((a) => a.message);
    assert.deepEqual(said.sort(), [
      "Turned off beta features",
      "Turned on beta features",
    ]);
  });

  test("switching to the state it already has writes nothing", async () => {
    await asUser(ADMIN, () => setBetaFeatures(false, CATALOG));
    assert.equal((await db.select().from(activities)).length, 0);
  });

  test("beta features stay on while a feature still needs them", async () => {
    await asUser(ADMIN, () => setBetaFeatures(true, CATALOG));
    locked = "2 apps still deploy their pull requests. Turn those off first.";
    await assert.rejects(
      asUser(ADMIN, () => setBetaFeatures(false, CATALOG)),
      /Turn those off first/,
    );
    assert.equal(await betaFeaturesOn(), true);
  });

  test("a gate names the feature and says beta features are off", async () => {
    await assert.rejects(
      asUser(ADMIN, () => requireBetaFeature("crons", CATALOG)),
      /Cron jobs is a beta feature, and beta features are off/,
    );
  });

  test("only an instance admin reads or switches them", async () => {
    await assert.rejects(asUser(MEMBER, () => betaFeaturesState(CATALOG)));
    await assert.rejects(asUser(MEMBER, () => setBetaFeatures(true, CATALOG)));
    assert.equal(await betaFeaturesOn(), false);
  });
});
