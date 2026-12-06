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
import type { ExtensionDef } from "./catalog";
import {
  extensionOn,
  listExtensions,
  requireExtension,
  setExtension,
} from "./settings";

const ADMIN = "admin1";
const MEMBER = "member2";
let locked: string | null = null;
const CATALOG: ExtensionDef[] = [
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

describe("extensions", () => {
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
    await pg.exec("delete from instance_extensions; delete from activities");
    await seedIdentity(db, {
      users: [
        { id: ADMIN, teamId: TEAM_A, role: "owner", isInstanceAdmin: true },
        { id: MEMBER, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
      ],
    });
  });

  test("every Extension starts off, with what it is and nothing using it", async () => {
    const list = await asUser(ADMIN, () => listExtensions(CATALOG));
    assert.deepEqual(
      list.map((e) => [e.key, e.enabled, e.usage]),
      [
        ["previews", false, null],
        ["crons", false, null],
      ],
    );
    assert.equal(list[0].offConsequence, "New pull requests get no preview.");
    assert.equal(await extensionOn("previews"), false);
  });

  test("an admin switches one on and off, and each switch is in the activity", async () => {
    await asUser(ADMIN, () => setExtension("crons", true, CATALOG));
    assert.equal(await extensionOn("crons"), true);
    assert.equal(await extensionOn("previews"), false);
    await asUser(ADMIN, () => requireExtension("crons", CATALOG));
    await asUser(ADMIN, () => setExtension("crons", false, CATALOG));
    assert.equal(await extensionOn("crons"), false);
    const said = (await db.select().from(activities)).map((a) => a.message);
    assert.deepEqual(said.sort(), [
      "Turned off the Cron jobs Extension",
      "Turned on the Cron jobs Extension",
    ]);
  });

  test("switching to the state it already has writes nothing", async () => {
    await asUser(ADMIN, () => setExtension("crons", false, CATALOG));
    assert.equal((await db.select().from(activities)).length, 0);
  });

  test("an Extension still in use cannot be turned off", async () => {
    await asUser(ADMIN, () => setExtension("previews", true, CATALOG));
    locked = "2 apps still deploy their pull requests. Turn those off first.";
    await assert.rejects(
      asUser(ADMIN, () => setExtension("previews", false, CATALOG)),
      /Turn those off first/,
    );
    assert.equal(await extensionOn("previews"), true);
  });

  test("a gate names the Extension that is off", async () => {
    await assert.rejects(
      asUser(ADMIN, () => requireExtension("crons", CATALOG)),
      /Cron jobs is an Extension that is off/,
    );
  });

  test("a key outside the catalog is refused", async () => {
    await assert.rejects(
      asUser(ADMIN, () => setExtension("nope", true, CATALOG)),
      /no Extension called "nope"/,
    );
  });

  test("only an instance admin lists or switches them", async () => {
    await assert.rejects(asUser(MEMBER, () => listExtensions(CATALOG)));
    await assert.rejects(
      asUser(MEMBER, () => setExtension("crons", true, CATALOG)),
    );
    assert.equal(await extensionOn("crons"), false);
  });
});
