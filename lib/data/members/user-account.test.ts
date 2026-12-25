import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { account, session, twoFactor } from "../../db/schema/auth";
import { memberships } from "../../db/schema/control-plane/access-control";
import { activities } from "../../db/schema/control-plane/activity";
import { apiTokens } from "../../db/schema/control-plane/api-tokens";
import { extensionUserGrants } from "../../db/schema/control-plane/extensions";
import { ipAssignments } from "../../db/schema/control-plane/network";
import { users } from "../../db/schema/control-plane/identity";
import { nowIso } from "../../ids";
import { recordActivity } from "../activity";
import { upsertEnv } from "../env";
import { runWithIdentity } from "../../auth/request-context";
import { seedApp, seedServer } from "../app-graph-test-helpers";
import { seedIdentity, TEAM_A, TEAM_B } from "../identity-test-helpers";
import { exportUser, readUser, setUserIdentity } from "./user-account";

const CUSTOMER = "user_customer";
const COLLEAGUE = "user_colleague";
const ADMIN = "user_admin";
const HELPDESK = "user_helpdesk";
const ACTOR = { actor: "Anna via hosting" };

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
  await truncateAll(pg);
  await seedIdentity(db, {
    users: [
      {
        id: CUSTOMER,
        teamId: TEAM_A,
        role: "owner",
        isInstanceAdmin: false,
        email: "Ada@Acme.com",
      },
      { id: COLLEAGUE, teamId: TEAM_B, role: "owner", isInstanceAdmin: false },
      { id: ADMIN, teamId: TEAM_B, role: "member", isInstanceAdmin: true },
      { id: HELPDESK, teamId: TEAM_B, role: "member" },
    ],
  });
  await db.insert(memberships).values({
    id: "mem_customer_b",
    userId: CUSTOMER,
    teamId: TEAM_B,
    role: "member",
    createdAt: nowIso(),
  });
  await db.insert(extensionUserGrants).values({
    userId: HELPDESK,
    permission: "ext.hosting.support",
    grantedAt: nowIso(),
  });
});

const refusal = (key: string) => (e: unknown) =>
  (e as { key?: string }).key === key;
const rowOf = async (id: string) =>
  (await db.select().from(users).where(eq(users.id, id)))[0]!;

test("readUser finds a person by id or by email, whatever its case", async () => {
  const ada = {
    userId: CUSTOMER,
    name: CUSTOMER,
    email: "Ada@Acme.com",
    locale: null,
    activated: true,
    staff: false,
  };
  assert.deepEqual(await readUser({ userId: CUSTOMER }), ada);
  assert.deepEqual(await readUser({ email: " ada@acme.COM " }), ada);
  assert.equal(await readUser({ userId: "user_nobody" }), null);
  assert.equal(await readUser({ email: "nobody@acme.com" }), null);
});

test("readUser says who has no password yet and who is staff", async () => {
  await db.delete(account).where(eq(account.userId, CUSTOMER));
  assert.equal((await readUser({ userId: CUSTOMER }))!.activated, false);
  assert.equal((await readUser({ userId: ADMIN }))!.staff, true);
  assert.equal((await readUser({ userId: HELPDESK }))!.staff, true);
});

test("setUserIdentity changes only what it is given and says who did it", async () => {
  await setUserIdentity(CUSTOMER, { name: " Ada Rossi " }, ACTOR);
  assert.equal((await rowOf(CUSTOMER)).name, "Ada Rossi");
  assert.equal((await rowOf(CUSTOMER)).locale, null);
  await setUserIdentity(CUSTOMER, { locale: "it" }, ACTOR);
  assert.equal((await rowOf(CUSTOMER)).name, "Ada Rossi");
  assert.equal((await rowOf(CUSTOMER)).locale, "it");
  await setUserIdentity(CUSTOMER, {}, ACTOR);

  const log = await db.select().from(activities);
  assert.deepEqual(
    log.map((a) => [a.teamId, a.actor, a.messageKey]),
    [
      [null, ACTOR.actor, "instance.userChanged"],
      [null, ACTOR.actor, "instance.userChanged"],
    ],
  );
});

test("setUserIdentity refuses a staff account, an empty name and an unknown language", async () => {
  for (const id of [ADMIN, HELPDESK]) {
    await assert.rejects(
      setUserIdentity(id, { name: "Changed" }, ACTOR),
      refusal("members.users.staff"),
    );
    assert.equal((await rowOf(id)).name, id);
  }
  await assert.rejects(
    setUserIdentity(CUSTOMER, { name: "  " }, ACTOR),
    refusal("account.nameRequired"),
  );
  await assert.rejects(
    setUserIdentity(CUSTOMER, { locale: "xx" as "it" }, ACTOR),
    refusal("locale.unknown"),
  );
  await assert.rejects(
    setUserIdentity("user_nobody", { name: "X" }, ACTOR),
    refusal("account.userNotFound"),
  );
  assert.deepEqual(await db.select().from(activities), []);
});

const holding = (id: string, teamId: string, address: string) => ({
  id,
  serverId: "srv_1",
  address,
  teamId,
  teamName: teamId,
  billingClientRef: "client-42",
  assignedBy: "Anna",
  assignedAt: nowIso(),
});

test("exportUser gives the owned team's log and addresses, and only name and role elsewhere", async () => {
  await recordActivity("app", "Created app shop", "Ada", null, TEAM_A);
  await recordActivity("app", "Created app secret-plan", "Bob", null, TEAM_B);
  await recordActivity("instance", "Changed the platform", "Anna");
  await db
    .insert(ipAssignments)
    .values([
      holding("ipa_a", TEAM_A, "203.0.113.20"),
      holding("ipa_b", TEAM_B, "203.0.113.21"),
    ]);

  const out = await exportUser(CUSTOMER);
  assert.equal(out.account.userId, CUSTOMER);
  assert.equal(out.account.email, "Ada@Acme.com");
  assert.deepEqual(out.teams, [
    { teamId: TEAM_A, name: "alpha", role: "owner" },
    { teamId: TEAM_B, name: "beta", role: "member" },
  ]);
  assert.deepEqual(
    out.activity.map((a) => [a.teamId, a.message]),
    [[TEAM_A, "Created app shop"]],
  );
  assert.deepEqual(
    out.addresses.map((a) => a.address),
    ["203.0.113.20"],
  );
  assert.equal(out.cursor, null);
  await assert.rejects(
    exportUser("user_nobody"),
    refusal("account.userNotFound"),
  );
});

test("exportUser of someone who owns no team has no log and no address", async () => {
  await recordActivity("app", "Created app shop", "Bob", null, TEAM_B);
  const out = await exportUser(HELPDESK);
  assert.deepEqual(out.activity, []);
  assert.deepEqual(out.addresses, []);
});

test("exportUser holds no secret", async () => {
  await seedServer(db);
  await seedApp(db, { id: "prj_shop", slug: "shop" });
  await runWithIdentity({ userId: CUSTOMER, teamId: TEAM_A }, () =>
    upsertEnv({
      appId: "prj_shop",
      key: "STRIPE",
      value: "leak-env",
      type: "secret",
    }),
  );
  await db.update(account).set({ password: "leak-password" });
  await db.insert(session).values({
    id: "leak-session",
    userId: CUSTOMER,
    token: "leak-session-token",
    expiresAt: new Date(Date.now() + 60_000),
  });
  await db.insert(twoFactor).values({
    id: "leak-2fa",
    userId: CUSTOMER,
    secret: "leak-2fa-secret",
    backupCodes: "leak-2fa-codes",
  });
  await db.insert(apiTokens).values({
    id: "leak-token",
    userId: CUSTOMER,
    name: "ci",
    tokenHash: "leak-token-hash",
    prefix: "leak-prefix",
    createdAt: nowIso(),
  } as typeof apiTokens.$inferInsert);

  const out = await exportUser(CUSTOMER);
  assert.ok(out.activity.length > 0);
  assert.doesNotMatch(JSON.stringify(out), /leak/);
  // Named one by one: a column added to a table must not reach the export by itself.
  assert.deepEqual(Object.keys(out.account).sort(), [
    "createdAt",
    "email",
    "locale",
    "name",
    "userId",
    "username",
  ]);
  assert.deepEqual(Object.keys(out.activity[0]!).sort(), [
    "actor",
    "appId",
    "createdAt",
    "databaseId",
    "id",
    "message",
    "teamId",
    "type",
  ]);
});

test("exportUser pages the log 500 at a time, with nothing lost or twice", async () => {
  await db.insert(activities).values(
    Array.from({ length: 1001 }, (_, i) => ({
      id: `act_${i}`,
      teamId: TEAM_A,
      type: "app",
      message: `entry ${i}`,
      actor: "Ada",
      createdAt: "2026-12-01T00:00:00.000Z",
    })),
  );
  const seen: string[] = [];
  const sizes: number[] = [];
  let cursor: string | null = null;
  do {
    const page: Awaited<ReturnType<typeof exportUser>> = await exportUser(
      CUSTOMER,
      cursor,
    );
    sizes.push(page.activity.length);
    seen.push(...page.activity.map((a) => a.message));
    cursor = page.cursor;
  } while (cursor);
  assert.deepEqual(sizes, [500, 500, 1]);
  assert.equal(new Set(seen).size, 1001);
  assert.equal(seen[0], "entry 1000");
  for (const bad of ["x", "1; drop", "-1", "9".repeat(30)])
    await assert.rejects(exportUser(CUSTOMER, bad), refusal("api.badCursor"));
});
