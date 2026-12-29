import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import type { ReactElement } from "react";

import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb, getDb } from "../../db/client";
import {
  membershipCapabilities,
  memberships,
} from "../../db/schema/control-plane/access-control";
import { activities } from "../../db/schema/control-plane/activity";
import { teams } from "../../db/schema/control-plane/identity";
import { ALL_CAPABILITIES } from "../../types/identity";
import { runWithIdentity } from "../../auth/request-context";
import { UserError } from "../../i18n/user-error";
import { setStoredPublicBaseUrl } from "../../public-url";
import { seedIdentity, TEAM_A, USER_1 } from "../identity-test-helpers";
import { writeProfileAtBoot } from "../hosting/profile";
import { createTeam, insertTeam, mayCreateTeams, renameTeam } from "./index";
import WelcomePage from "../../../app/welcome/page";
import { NoActiveServicesScreen } from "../../../components/teams/no-active-services";
import { TwoFactorLockScreen } from "../../../components/settings/security/two-factor-lock-screen";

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

const teamRow = async (id: string) =>
  (await db.select().from(teams).where(eq(teams.id, id)))[0];
const ownersOf = (teamId: string) =>
  db
    .select({ userId: memberships.userId, role: memberships.role })
    .from(memberships)
    .where(eq(memberships.teamId, teamId));

test("insertTeam makes the given person its owner, with nobody signed in", async () => {
  await seed("hosting");
  const team = await getDb().transaction((tx) =>
    insertTeam(tx, { name: " Acme ", image: null, ownerUserId: CUSTOMER }),
  );
  assert.equal(team.name, "Acme");
  assert.equal(team.slug, "acme");
  assert.equal((await teamRow(team.id))!.founderUserId, CUSTOMER);
  assert.deepEqual(await ownersOf(team.id), [
    { userId: CUSTOMER, role: "owner" },
  ]);
  const caps = await db
    .select({ capability: membershipCapabilities.capability })
    .from(membershipCapabilities)
    .innerJoin(
      memberships,
      eq(memberships.id, membershipCapabilities.membershipId),
    )
    .where(eq(memberships.teamId, team.id));
  assert.equal(caps.length, ALL_CAPABILITIES.length);
  const again = await getDb().transaction((tx) =>
    insertTeam(tx, { name: "Acme", image: null, ownerUserId: CUSTOMER }),
  );
  assert.notEqual(again.slug, team.slug);
});

test("insertTeam leaves nothing behind when its transaction fails", async () => {
  await seed("hosting");
  const before = await db.$count(teams);
  await assert.rejects(
    getDb().transaction(async (tx) => {
      await insertTeam(tx, {
        name: "Acme",
        image: null,
        ownerUserId: CUSTOMER,
      });
      throw new Error("later step failed");
    }),
    /later step failed/,
  );
  assert.equal(await db.$count(teams), before);
  const refuse = (input: { name: string; image: string | null }) =>
    getDb().transaction((tx) =>
      insertTeam(tx, { ...input, ownerUserId: CUSTOMER }),
    );
  await assert.rejects(
    refuse({ name: " ", image: null }),
    refusal("teams.nameRequired"),
  );
  await assert.rejects(
    refuse({ name: "Bad", image: "https://x.io/a.png" }),
    refusal("account.pictureUnsupported"),
  );
});

test("standard: createTeam still makes the caller the owner", async () => {
  await seed("standard");
  // Past the rows it switches team, which needs a request's cookies.
  await as(CUSTOMER, () => createTeam({ name: "Mine" })).catch(() => {});
  const [mine] = await db.select().from(teams).where(eq(teams.slug, "mine"));
  assert.equal(mine!.founderUserId, CUSTOMER);
  assert.deepEqual(await ownersOf(mine!.id), [
    { userId: CUSTOMER, role: "owner" },
  ]);
});

test("renameTeam keeps the slug and names who did it, once per change", async () => {
  await seed("hosting");
  const before = (await teamRow(TEAM_A))!;
  const by = { actor: "Anna via hosting" };
  await renameTeam(TEAM_A, " Acme ", by);
  await renameTeam(TEAM_A, "Acme", by);
  const after = (await teamRow(TEAM_A))!;
  assert.equal(after.name, "Acme");
  assert.equal(after.slug, before.slug);
  const log = await db.select().from(activities);
  assert.deepEqual(
    log.map((a) => [a.teamId, a.actor, a.message]),
    [[TEAM_A, by.actor, `Renamed this team from ${before.name} to Acme`]],
  );
  await assert.rejects(
    renameTeam(TEAM_A, " ", by),
    refusal("teams.nameRequired"),
  );
  await assert.rejects(
    renameTeam("team_nobody", "X", by),
    refusal("teams.notFound"),
  );
});
