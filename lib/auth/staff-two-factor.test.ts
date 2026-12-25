import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, truncateAll, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { extensionUserGrants } from "../db/schema/control-plane/extensions";
import { seedIdentity, TEAM_A, USER_1 } from "../data/identity-test-helpers";
import { writeProfileAtBoot } from "../data/hosting/profile";
import { requireInstanceAdmin } from "../membership";
import { UserError } from "../i18n/user-error";
import { runWithIdentity } from "./request-context";
import { isStaffUser, staffNeedsTwoFactor } from "./staff-two-factor";

const GRANTED = "user_granted";
const CUSTOMER = "user_customer";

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
  await truncateAll(pg);
});

// The profile is written before anyone exists, as at a first boot.
async function seed(profile: "standard" | "hosting") {
  await writeProfileAtBoot(profile);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: GRANTED, teamId: TEAM_A, role: "viewer" },
      { id: CUSTOMER, teamId: TEAM_A, role: "viewer" },
    ],
  });
  await db.insert(extensionUserGrants).values({
    userId: GRANTED,
    permission: "ext.hosting.support",
    grantedAt: "2026-01-01T00:00:00.000Z",
  });
}

const enrol = (id: string) =>
  pg.query(`update users set two_factor_enabled = true where id = $1`, [id]);

const asAdmin = () =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, requireInstanceAdmin);

test("staff is an instance admin or a grant holder, in any profile", async () => {
  await seed("standard");
  assert.equal(await isStaffUser(USER_1), true);
  assert.equal(await isStaffUser(GRANTED), true);
  assert.equal(await isStaffUser(CUSTOMER), false);
});

test("standard profile: an admin without 2FA passes", async () => {
  await seed("standard");
  assert.equal(await staffNeedsTwoFactor(USER_1), false);
  assert.deepEqual(await asAdmin(), { userId: USER_1 });
});

test("hosting: an admin without 2FA is refused with access.staffTwoFactor", async () => {
  await seed("hosting");
  await assert.rejects(
    asAdmin(),
    (e) => e instanceof UserError && e.key === "access.staffTwoFactor",
  );
});

test("hosting: an admin with 2FA passes", async () => {
  await seed("hosting");
  await enrol(USER_1);
  assert.deepEqual(await asAdmin(), { userId: USER_1 });
});

test("hosting: a grant holder without 2FA needs it; a plain customer does not", async () => {
  await seed("hosting");
  assert.equal(await staffNeedsTwoFactor(GRANTED), true);
  assert.equal(await staffNeedsTwoFactor(CUSTOMER), false);
  await enrol(GRANTED);
  assert.equal(await staffNeedsTwoFactor(GRANTED), false);
});
