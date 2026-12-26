import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { account, session, twoFactor } from "../../db/schema/auth";
import { memberships } from "../../db/schema/control-plane/access-control";
import { accountLinks } from "../../db/schema/control-plane/account-links";
import { activities } from "../../db/schema/control-plane/activity";
import { apiTokens } from "../../db/schema/control-plane/api-tokens";
import { extensionUserGrants } from "../../db/schema/control-plane/extensions";
import { instanceBranding } from "../../db/schema/control-plane/instance";
import { users } from "../../db/schema/control-plane/identity";
import { runWithIdentity } from "../../auth/request-context";
import { __resetBrandForTest } from "../../branding/current";
import { nowIso } from "../../ids";
import { setStoredPublicBaseUrl } from "../../public-url";
import { recordActivity } from "../activity";
import { seedApp, seedServer } from "../app-graph-test-helpers";
import { loadBrand } from "../branding/store";
import { upsertEnv } from "../env";
import { seedIdentity, TEAM_A, TEAM_B } from "../identity-test-helpers";
import { updateInstanceEmail } from "../instance-settings/instance-email";
import { assertOnlyItsBadge, runner } from "./gate-test-helpers";
import { seedProfile } from "./instance-test-helpers";
import { userActions } from "./users";

const STAFF = "user_staff";
const HELPDESK = "user_helpdesk";
const CUSTOMER = "user_customer";
const ANNA = { id: STAFF, name: "Anna" };
const PANEL = "https://deplo.example.com";
const run = runner(userActions);

let db: TestDb;
let pg: PGlite;
let mails: { text: string }[] = [];
const realFetch = globalThis.fetch;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  setStoredPublicBaseUrl(PANEL);
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    mails.push(JSON.parse(String(init!.body)));
    return new Response("{}");
  }) as typeof fetch;
});
after(async () => {
  globalThis.fetch = realFetch;
  setStoredPublicBaseUrl(null);
  __resetBrandForTest();
  __resetTestDb();
  await pg.close();
});
beforeEach(async () => {
  mails = [];
  await truncateAll(pg);
  await seedProfile("hosting");
  await seedIdentity(db, {
    users: [
      { id: STAFF, teamId: TEAM_B, role: "owner", isInstanceAdmin: true },
      { id: HELPDESK, teamId: TEAM_B, role: "member" },
      { id: CUSTOMER, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
    ],
  });
  await db.insert(extensionUserGrants).values({
    userId: HELPDESK,
    permission: "ext.hosting.support",
    grantedAt: nowIso(),
  });
});

const refusal = (key: string) => (e: unknown) =>
  (e as { key?: string }).key === key;
const provision = (email = "ada@acme.com") =>
  run("users.provision", { email, name: "Ada", locale: "it" }, ANNA);

test("every user action refuses whoever is not on its own badge", () =>
  assertOnlyItsBadge(userActions, { admin: STAFF, teamId: TEAM_B }));

test("users.provision makes a person with no password, and says who did it", async () => {
  const { userId } = await provision();
  assert.deepEqual(await run("users.read", { userId }), {
    userId,
    name: "Ada",
    email: "ada@acme.com",
    locale: "it",
    activated: false,
    staff: false,
  });
  const [entry] = await db.select().from(activities);
  assert.deepEqual(
    [
      entry!.messageKey,
      entry!.actor,
      entry!.actorUserId,
      entry!.actorExtension,
    ],
    ["instance.userCreated", "Anna", STAFF, "hosting"],
  );
});

test("users.provision with a taken email answers CONFLICT", async () => {
  await provision();
  await assert.rejects(
    provision("ADA@acme.com"),
    (e: { code?: string }) => e.code === "CONFLICT",
  );
});

test("users.read finds by email, and says null for nobody", async () => {
  const { userId } = await provision();
  const found = await run("users.read", { email: "Ada@Acme.com" });
  assert.equal(found!.userId, userId);
  assert.equal((await run("users.read", { userId: HELPDESK }))!.staff, true);
  assert.equal(await run("users.read", { email: "nobody@acme.com" }), null);
});

test("users.update changes a pending email, and name and language always", async () => {
  const { userId } = await provision();
  await run("users.update", { userId, email: "ada@new.com", locale: "en" });
  const ada = await run("users.read", { userId });
  assert.deepEqual([ada!.email, ada!.locale], ["ada@new.com", "en"]);
  await assert.rejects(
    run("users.update", { userId, email: `${CUSTOMER}@example.io` }),
    (e: { code?: string }) => e.code === "CONFLICT",
  );
  await run("users.update", { userId: CUSTOMER, name: "Bob" });
  assert.equal((await run("users.read", { userId: CUSTOMER }))!.name, "Bob");
});

test("users.update takes no web address in the name of who gets the activation email", async () => {
  const { userId } = await provision();
  const before = await run("users.read", { userId });
  const name = "You won, claim at https://evil.example";
  await assert.rejects(
    run("users.update", { userId, name, email: "ada@new.com" }),
    refusal("accountLinks.nameInvalid"),
  );
  assert.deepEqual(await run("users.read", { userId }), before);
  await run("users.update", { userId: CUSTOMER, name });
  assert.equal((await run("users.read", { userId: CUSTOMER }))!.name, name);
});

test("users.update refuses an activated customer's email, and then changes nothing", async () => {
  const before = await run("users.read", { userId: CUSTOMER });
  await assert.rejects(
    run("users.update", { userId: CUSTOMER, name: "Bob", email: "b@new.com" }),
    refusal("accountLinks.emailLocked"),
  );
  assert.deepEqual(await run("users.read", { userId: CUSTOMER }), before);
});

test("no action changes or opens a staff account, even one with no password", async () => {
  await db.delete(account);
  const before = await db.select().from(users);
  for (const userId of [STAFF, HELPDESK])
    for (const call of [
      () => run("users.update", { userId, name: "Changed" }),
      () => run("users.update", { userId, email: "changed@acme.com" }),
      () => run("users.activation_link", { userId, send: false }),
      () => run("users.activation_link", { userId, send: true }),
      () => run("users.login_link", { userId, teamId: TEAM_B }),
    ])
      await assert.rejects(call, refusal("members.users.staff"));
  assert.deepEqual(await db.select().from(users), before);
  assert.equal(await db.$count(accountLinks), 0);
  assert.deepEqual(mails, []);
});

test("users.activation_link answers the link, or sends it and answers only when it ends", async () => {
  const { userId } = await provision();
  const link = (await run("users.activation_link", {
    userId,
    send: false,
  })) as { url: string; expiresAt: string };
  assert.match(
    link.url,
    /^https:\/\/deplo\.example\.com\/activate\/[\w-]{20,}$/,
  );

  await db.insert(instanceBranding).values({
    id: "default",
    senderName: "Acme",
    senderAddress: "hello@acme.com",
    updatedAt: nowIso(),
  });
  await loadBrand();
  await db.update(users).set({ twoFactorEnabled: true });
  await runWithIdentity({ userId: STAFF, teamId: TEAM_B }, () =>
    updateInstanceEmail({ provider: "resend", secret: "re_123" }),
  );
  const sent = await run("users.activation_link", { userId, send: true });
  const [row] = await db.select().from(accountLinks);
  assert.deepEqual(sent, { sent: true, expiresAt: row!.expiresAt });
  assert.match(mails[0]!.text, /\/activate\/[\w-]+/);
  const token = /\/activate\/([\w-]+)/.exec(mails[0]!.text)![1]!;
  assert.doesNotMatch(
    JSON.stringify(await db.select().from(activities)),
    new RegExp(token),
  );
});

test("users.login_link opens the customer's own team or App, never another's", async () => {
  await seedServer(db);
  await seedApp(db, { id: "prj_theirs", slug: "theirs", teamId: TEAM_B });
  await seedApp(db, { id: "prj_web", slug: "web" });
  for (const target of [{ teamId: TEAM_A }, { appId: "prj_web" }]) {
    const { url } = await run("users.login_link", {
      userId: CUSTOMER,
      ...target,
    });
    assert.match(
      url,
      /^https:\/\/deplo\.example\.com\/api\/login-link\/[\w-]+$/,
    );
  }
  for (const target of [{ teamId: TEAM_B }, { appId: "prj_theirs" }])
    await assert.rejects(
      run("users.login_link", { userId: CUSTOMER, ...target }),
      refusal("accountLinks.notMember"),
    );
});

test("users.export refuses a staff account", () =>
  assert.rejects(
    run("users.export", { userId: STAFF }),
    (e: { key?: string }) => e.key === "members.users.staff",
  ));

test("users.export holds no secret, nor the log of a team they are only a member of", async () => {
  await db.insert(memberships).values({
    id: "mem_b",
    userId: CUSTOMER,
    teamId: TEAM_B,
    role: "member",
    createdAt: nowIso(),
  });
  await recordActivity("app", "Created app shop", "Ada", null, TEAM_A);
  await recordActivity("app", "Created app other", "Bob", null, TEAM_B);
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
    token: "leak-token",
    expiresAt: new Date(Date.now() + 60_000),
  });
  await db.insert(twoFactor).values({
    id: "leak-2fa",
    userId: CUSTOMER,
    secret: "leak-2fa-secret",
    backupCodes: "leak-codes",
  });
  await db.insert(apiTokens).values({
    id: "leak-api",
    userId: CUSTOMER,
    name: "ci",
    tokenHash: "leak-hash",
    prefix: "leak-prefix",
    createdAt: nowIso(),
  } as typeof apiTokens.$inferInsert);
  const { url } = await run("users.login_link", {
    userId: CUSTOMER,
    teamId: TEAM_A,
  });
  const out = await run("users.export", { userId: CUSTOMER });
  const text = JSON.stringify(out);
  assert.doesNotMatch(text, /leak/);
  assert.ok(!text.includes(url.split("/").at(-1)!));
  assert.ok(out.activity.some((a) => a.message === "Created app shop"));
  assert.ok(out.activity.every((a) => a.teamId === TEAM_A));
  assert.deepEqual(
    out.teams.map((t) => [t.teamId, t.role]),
    [
      [TEAM_A, "owner"],
      [TEAM_B, "member"],
    ],
  );
  const [customer] = await db
    .select()
    .from(users)
    .where(eq(users.id, CUSTOMER));
  assert.equal(out.account.email, customer!.email);
});
