import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import type { ReactElement } from "react";

import { makeTestDb, truncateAll, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { runWithIdentity } from "../auth/request-context";
import { UserError } from "../i18n/user-error";
import { setStoredPublicBaseUrl } from "../public-url";
import { seedIdentity, TEAM_A, USER_1 } from "./identity-test-helpers";
import { writeProfileAtBoot } from "./hosting/profile";
import { createTeam, mayCreateTeams } from "./teams";
import WelcomePage from "../../app/welcome/page";
import { NoActiveServicesScreen } from "../../components/teams/no-active-services";
import { TwoFactorLockScreen } from "../../components/settings/security/two-factor-lock-screen";

const CUSTOMER = "user_customer";

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  setStoredPublicBaseUrl("https://deplo.example.com");
});
after(async () => {
  setStoredPublicBaseUrl(null);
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
      { id: CUSTOMER, teamId: TEAM_A, role: "viewer" },
    ],
  });
}

const as = <T>(userId: string, fn: () => Promise<T>) =>
  runWithIdentity({ userId, teamId: TEAM_A }, fn);

// An empty name: the refusal after the gate, so no cookie is written outside a request.
const passTheGate = () => createTeam({ name: "" });
const refusal = (key: string) => (e: unknown) =>
  e instanceof UserError && e.key === key;

const enrolAdmin = () =>
  pg.query(`update users set two_factor_enabled = true where id = $1`, [
    USER_1,
  ]);

const leaveEveryTeam = (userId: string) =>
  pg.query(`delete from memberships where user_id = $1`, [userId]);

const welcome = async (userId: string) =>
  ((await as(userId, WelcomePage)) as ReactElement).type;

test("standard: anyone signed in may create a team", async () => {
  await seed("standard");
  assert.equal(await as(CUSTOMER, mayCreateTeams), true);
  await assert.rejects(
    as(CUSTOMER, passTheGate),
    refusal("teams.nameRequired"),
  );
});

test("hosting: a customer may not; createTeam throws teams.fromProvider", async () => {
  await seed("hosting");
  assert.equal(await as(CUSTOMER, mayCreateTeams), false);
  await assert.rejects(
    as(CUSTOMER, () => createTeam({ name: "Mine" })),
    refusal("teams.fromProvider"),
  );
});

test("hosting: an instance admin may", async () => {
  await seed("hosting");
  await enrolAdmin();
  assert.equal(await as(USER_1, mayCreateTeams), true);
  await assert.rejects(as(USER_1, passTheGate), refusal("teams.nameRequired"));
});

test("hosting: /welcome with no team shows No active services", async () => {
  await seed("hosting");
  await leaveEveryTeam(CUSTOMER);
  assert.equal(await welcome(CUSTOMER), NoActiveServicesScreen);
});

test("hosting: /welcome asks an admin without 2FA to turn it on", async () => {
  await seed("hosting");
  await leaveEveryTeam(USER_1);
  const screen = (await as(USER_1, WelcomePage)) as ReactElement<{
    staff: boolean;
  }>;
  assert.equal(screen.type, TwoFactorLockScreen);
  assert.equal(screen.props.staff, true);

  await enrolAdmin();
  assert.notEqual(await welcome(USER_1), TwoFactorLockScreen);
  assert.notEqual(await welcome(USER_1), NoActiveServicesScreen);
});

const closing = (userId: string) =>
  pg.query(
    `update teams set suspended_at = now(), terminate_after = now() + interval '7 days'
     where id in (select team_id from memberships where user_id = $1)`,
    [userId],
  );

for (const profile of ["standard", "hosting"] as const)
  test(`${profile}: /welcome lets an admin whose only team closes cancel it or start another`, async () => {
    await seed(profile);
    await enrolAdmin();
    await closing(USER_1);
    const screen = (await as(USER_1, WelcomePage)) as ReactElement;
    assert.notEqual(screen.type, NoActiveServicesScreen);
    const html = JSON.stringify(screen);
    assert.match(html, new RegExp(`"closing":\\[\\{"id":"${TEAM_A}"`));
    // Its members still read that nothing is left.
    assert.equal(await welcome(CUSTOMER), NoActiveServicesScreen);
  });
