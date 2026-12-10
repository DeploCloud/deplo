import { test, describe, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { activities } from "../../db/schema/control-plane/activity";
import { runWithIdentity } from "../../auth/request-context";
import {
  seedIdentity,
  TEAM_A,
  TRUNCATE_IDENTITY,
  USER_1,
} from "../identity-test-helpers";
import { uniqueAutoDomainName } from "../domains/hostname-claim";
import {
  generatedDomainZone,
  normalizeGeneratedZone,
  setGeneratedDomainZone,
} from "./generated-zone";

const MEMBER = "user_member";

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
  await pg.exec(`truncate table instance_settings, activities restart identity cascade;
    ${TRUNCATE_IDENTITY}`);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner", isInstanceAdmin: true },
      { id: MEMBER, teamId: TEAM_A, role: "member", isInstanceAdmin: false },
    ],
  });
});

const as = <T>(userId: string, fn: () => Promise<T>) =>
  runWithIdentity({ userId, teamId: TEAM_A }, fn);

describe("the zone of generated App addresses (DEP-305)", () => {
  test("is deplo.site until an admin sets one, and only an admin can", async () => {
    assert.equal(await generatedDomainZone(), null);
    await assert.rejects(() =>
      as(MEMBER, () => setGeneratedDomainZone("apps.acme.com")),
    );
    const saved = await as(USER_1, () =>
      setGeneratedDomainZone(" *.Apps.Acme.com. "),
    );
    assert.equal(saved.generatedDomainZone, "apps.acme.com");
    const [row] = await db.select().from(activities);
    assert.match(row.message ?? "", /apps\.acme\.com/);
  });

  test("new App addresses are minted in it", async () => {
    await as(USER_1, () => setGeneratedDomainZone("apps.acme.com"));
    const name = await as(USER_1, () =>
      uniqueAutoDomainName("web", "203.0.113.9"),
    );
    assert.match(name, /^web-[a-z0-9-]+\.apps\.acme\.com$/);
  });

  test("deplo.site or a blank goes back to the default; a non-domain is refused", () => {
    assert.equal(normalizeGeneratedZone("deplo.site"), null);
    assert.equal(normalizeGeneratedZone("  "), null);
    assert.equal(normalizeGeneratedZone(null), null);
    assert.throws(() => normalizeGeneratedZone("not a domain"));
    assert.throws(() => normalizeGeneratedZone("localhost"));
  });
});
