import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { graphql } from "graphql";

import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import {
  account as accountTable,
  passkey as passkeyTable,
  session as sessionTable,
} from "../../db/schema/auth";
import { accountLinks } from "../../db/schema/control-plane/account-links";
import { activities } from "../../db/schema/control-plane/activity";
import { deploMoves } from "../../db/schema/control-plane/deplo-move";
import { extensionUserGrants } from "../../db/schema/control-plane/extensions";
import {
  instanceBranding,
  rateLimits,
} from "../../db/schema/control-plane/instance";
import { users as usersTable } from "../../db/schema/control-plane/identity";
import { memberships } from "../../db/schema/control-plane/access-control";
import {
  BROWSER_AGENT,
  BROWSER_IP,
  makeBrowser,
} from "../../auth/browser-test-helpers";
import { getCurrentUser } from "../../auth/current-user";
import { verifyUserPassword } from "../../auth/password-credential";
import { runWithIdentity } from "../../auth/request-context";
import { login, startSessionForUser } from "../../auth/sign-in";
import { __resetBrandForTest } from "../../branding/current";
import { sha256Hex } from "../../crypto";
import { schema } from "../../graphql/schema";
import { UserError } from "../../i18n/user-error";
import { nowIso } from "../../ids";
import { setStoredPublicBaseUrl } from "../../public-url";
import { changePassword, updateEmail } from "../account";
import { seedApp, seedServer } from "../app-graph-test-helpers";
import { invalidateFrozen } from "../deplo-move/freeze";
import { seedIdentity, TEAM_A, TEAM_B } from "../identity-test-helpers";
import { updateInstanceEmail } from "../instance-settings/instance-email";
import { loadBrand } from "../branding/store";
import { updateUserAdmin } from "../members/instance-users";
import {
  confirmTwoFactorEnrolment,
  startTwoFactorEnrolment,
} from "../account/two-factor";
import {
  activate,
  activationLinkInfo,
  changePendingEmail,
  createPendingUser,
  insertPendingUser,
  issueActivationLink,
  mailActivationLink,
  makeActivationLink,
  sendActivationEmail,
  writePendingEmail,
} from "./activation";
import { issueLoginLink, makeLoginLink } from "./login-link";
import * as route from "@/app/api/login-link/[token]/route";

const PANEL = "https://deplo.example.com";
const STAFF = "user_staff";
const CUSTOMER = "user_customer";
const OTHER = "user_other";
const PASSWORD = "password1";
const CHOSEN = "Corr3ct-Horse!";

let db: TestDb;
let pg: PGlite;
const realFetch = globalThis.fetch;
let mails: { to: string[]; subject: string; text: string }[] = [];
let mailWorks = true;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  setStoredPublicBaseUrl(PANEL);
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    // Have I Been Pwned: an empty range, so no password is refused for it.
    if (!String(url).includes("resend")) return new Response("");
    if (!mailWorks) return new Response("no", { status: 500 });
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
  mailWorks = true;
  await truncateAll(pg);
  invalidateFrozen();
  await seedIdentity(db, {
    users: [
      { id: STAFF, teamId: TEAM_B, role: "owner", isInstanceAdmin: true },
      { id: CUSTOMER, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
      { id: OTHER, teamId: TEAM_A, role: "member" },
    ],
  });
});

const as = <T>(userId: string, teamId: string, fn: () => Promise<T>) =>
  runWithIdentity({ userId, teamId }, fn);
const staff = <T>(fn: () => Promise<T>) => as(STAFF, TEAM_B, fn);

const says = (key: string) => (e: unknown) =>
  e instanceof UserError && e.key === key;

const tokenOf = (url: string) => new URL(url).pathname.split("/").at(-1)!;
const sessionsOf = (userId: string) =>
  db.select().from(sessionTable).where(eq(sessionTable.userId, userId));
const expire = () =>
  db.update(accountLinks).set({ expiresAt: "2026-01-01T00:00:00.000Z" });

const pending = () =>
  staff(() =>
    createPendingUser({
      email: "Ada@Acme.com ",
      name: "Ada Lovelace",
      locale: "it",
    }),
  );
const activationLink = async (userId: string) =>
  tokenOf((await staff(() => issueActivationLink(userId))).url);
const loginLink = async (
  userId = CUSTOMER,
  target: Parameters<typeof issueLoginLink>[1] = { teamId: TEAM_A },
) => tokenOf((await staff(() => issueLoginLink(userId, target))).url);

type Browser = ReturnType<typeof makeBrowser>;
async function open(browser: Browser, token: string) {
  const res = await browser.visit(() =>
    route.GET(
      new Request(`${PANEL}/api/login-link/${token}`, {
        headers: browser.headers(),
      }),
      { params: Promise.resolve({ token }) },
    ),
  );
  return { status: res.status, to: res.headers.get("location") };
}
const whoIsIn = (browser: Browser) =>
  browser.visit(async () => (await getCurrentUser())?.id ?? null);
async function signedIn(userId: string, browser = makeBrowser()) {
  const res = await browser.visit(() =>
    login(`${userId}@example.io`, PASSWORD),
  );
  assert.ok(res.ok, "fixture: the password sign-in works");
  return browser;
}

async function codeFor(totpUri: string): Promise<string> {
  const { base32 } = await import("@better-auth/utils/base32");
  const { createOTP } = await import("@better-auth/utils/otp");
  const secret = new URL(totpUri).searchParams.get("secret")!;
  return createOTP(new TextDecoder().decode(base32.decode(secret)), {
    digits: 6,
    period: 30,
  }).totp();
}
async function enrol(userId: string) {
  const browser = await signedIn(userId);
  const { totpUri, recoveryCodes } = await browser.visit(() =>
    startTwoFactorEnrolment(PASSWORD),
  );
  const code = await codeFor(totpUri);
  await browser.visit(() => confirmTwoFactorEnrolment(code));
  await db.delete(sessionTable);
  return { totpUri, recoveryCodes };
}
const addPasskey = (userId: string) =>
  db.insert(passkeyTable).values({
    id: `pk_${userId}`,
    userId,
    credentialID: `cred_${userId}`,
    publicKey: "key",
    counter: 0,
    deviceType: "multiDevice",
    backedUp: true,
    rpId: "deplo.example.com",
  });
const mutate = (
  browser: Browser,
  source: string,
  variableValues: Record<string, unknown>,
) =>
  browser.visit(() =>
    graphql({ schema, source, variableValues, contextValue: {} }),
  );
const sendCode = (browser: Browser, code: string) =>
  mutate(
    browser,
    `mutation ($code: String!) { verifyTwoFactorLogin(code: $code) { viewer { id } } }`,
    { code },
  );

test("a pending user has no password, a free username and their language", async () => {
  const { userId } = await pending();
  const second = await staff(() =>
    createPendingUser({
      email: "b@acme.com",
      name: "Ada Lovelace",
      locale: null,
    }),
  );
  const rows = await db.select().from(usersTable);
  const ada = rows.find((u) => u.id === userId)!;
  assert.equal(ada.email, "ada@acme.com");
  assert.equal(ada.username, "ada-lovelace");
  assert.equal(ada.locale, "it");
  assert.equal(ada.isInstanceAdmin, false);
  assert.equal(
    rows.find((u) => u.id === second.userId)!.username,
    "ada-lovelace-2",
  );
  assert.deepEqual(
    await db.select().from(accountTable).where(eq(accountTable.userId, userId)),
    [],
  );
  const res = await makeBrowser().visit(() => login("ada@acme.com", CHOSEN));
  assert.equal(res.ok, false);
});

test("a second account with the same email, or an unknown language, is refused", async () => {
  await pending();
  await assert.rejects(pending(), says("account.emailTaken"));
  await assert.rejects(
    staff(() =>
      createPendingUser({ email: "c@acme.com", name: "C", locale: "xx" }),
    ),
    says("locale.unknown"),
  );
});

test("only an instance admin creates pending users and links", async () => {
  const { userId } = await pending();
  const customer = <T>(fn: () => Promise<T>) => as(CUSTOMER, TEAM_A, fn);
  for (const call of [
    () => createPendingUser({ email: "x@x.io", name: "X", locale: null }),
    () => issueActivationLink(userId),
    () => sendActivationEmail(userId),
    () => changePendingEmail(userId, "x@x.io"),
    () => issueLoginLink(OTHER, { teamId: TEAM_A }),
  ])
    await assert.rejects(customer(call as () => Promise<unknown>));
  assert.deepEqual(await db.select().from(accountLinks), []);
});

test("activation link works once and sets the password", async () => {
  const { userId } = await pending();
  const { url, expiresAt } = await staff(() => issueActivationLink(userId));
  assert.match(url, /^https:\/\/deplo\.example\.com\/activate\/[\w-]{20,}$/);
  const days = (Date.parse(expiresAt) - Date.now()) / 86_400_000;
  assert.ok(days > 6.99 && days <= 7, String(days));
  const token = tokenOf(url);
  assert.deepEqual(await activationLinkInfo(token), {
    name: "Ada Lovelace",
    email: "ada@acme.com",
  });

  const browser = makeBrowser();
  await browser.visit(() => activate(token, CHOSEN));
  assert.equal(await whoIsIn(browser), userId);
  assert.equal(await verifyUserPassword(userId, CHOSEN), true);
  assert.equal(await activationLinkInfo(token), null);
  await assert.rejects(
    makeBrowser().visit(() => activate(token, "An0ther-One!")),
    says("accountLinks.linkInvalid"),
  );
  assert.equal(await verifyUserPassword(userId, CHOSEN), true);
});

test("activating over the API signs in, and refuses a weak password without spending the link", async () => {
  const { userId } = await pending();
  const token = await activationLink(userId);
  const run = (browser: Browser, password: string) =>
    mutate(
      browser,
      `mutation ($token: String!, $password: String!) {
         activateAccount(token: $token, password: $password) { viewer { id } }
       }`,
      { token, password },
    );
  const browser = makeBrowser();
  const weak = await run(browser, "password");
  assert.match(weak.errors![0].message, /Choose a password/);
  assert.equal(await whoIsIn(browser), null);
  const ok = await run(browser, CHOSEN);
  assert.equal(ok.errors, undefined);
  assert.equal(await whoIsIn(browser), userId);
});

test("activation link expires after 7 days with the 'ask for a new one' page", async () => {
  const { userId } = await pending();
  const token = await activationLink(userId);
  await expire();
  assert.equal(await activationLinkInfo(token), null);
  await assert.rejects(
    makeBrowser().visit(() => activate(token, CHOSEN)),
    says("accountLinks.linkInvalid"),
  );
});

test("a new activation link voids the previous one", async () => {
  const { userId } = await pending();
  const first = await activationLink(userId);
  const second = await activationLink(userId);
  assert.equal(await activationLinkInfo(first), null);
  assert.ok(await activationLinkInfo(second));
});

test("no activation link for a user who already has a password", async () => {
  await assert.rejects(
    staff(() => issueActivationLink(CUSTOMER)),
    says("accountLinks.alreadyActive"),
  );
  await assert.rejects(
    staff(() => issueActivationLink("user_nobody")),
    says("account.userNotFound"),
  );
});

test("a password set by staff kills the live activation link", async () => {
  const { userId } = await pending();
  const token = await activationLink(userId);
  await staff(() =>
    updateUserAdmin({
      userId,
      isInstanceAdmin: false,
      suspended: false,
      canExposePorts: false,
      canMountHostVolumes: false,
      newPassword: "St4ff-Chose-It!",
    }),
  );
  assert.equal(await activationLinkInfo(token), null);
  await assert.rejects(
    makeBrowser().visit(() => activate(token, CHOSEN)),
    says("accountLinks.linkInvalid"),
  );
  assert.equal(await verifyUserPassword(userId, "St4ff-Chose-It!"), true);
});

test("a suspended person cannot activate, and the link still works once they are back", async () => {
  const { userId } = await pending();
  const token = await activationLink(userId);
  const suspend = (suspended: boolean) =>
    db.update(usersTable).set({ suspended }).where(eq(usersTable.id, userId));
  await suspend(true);
  await assert.rejects(
    makeBrowser().visit(() => activate(token, CHOSEN)),
    says("auth.signIn.suspended"),
  );
  assert.deepEqual(await sessionsOf(userId), []);
  await suspend(false);
  await makeBrowser().visit(() => activate(token, CHOSEN));
});

const saveUser = (userId: string, isInstanceAdmin: boolean) =>
  staff(() =>
    updateUserAdmin({
      userId,
      isInstanceAdmin,
      suspended: false,
      canExposePorts: false,
      canMountHostVolumes: false,
    }),
  );

test("a pending person made staff cannot be let in by an activation link", async () => {
  await turnOnEmail();
  for (const promote of [
    (userId: string) => saveUser(userId, true),
    (userId: string) => grant(userId),
  ]) {
    const { userId } = await pending();
    const token = await activationLink(userId);
    await promote(userId);

    assert.equal(await activationLinkInfo(token), null);
    await assert.rejects(
      makeBrowser().visit(() => activate(token, CHOSEN)),
      says("accountLinks.linkInvalid"),
    );
    for (const call of [
      () => makeActivationLink(userId),
      () => mailActivationLink(userId),
      () => writePendingEmail(userId, "attacker@evil.com"),
    ])
      await assert.rejects(
        staff(call as () => Promise<unknown>),
        says("accountLinks.staffPending"),
      );
    assert.equal(mails.length, 0);
    const [ada] = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.id, userId));
    assert.equal(ada.email, "ada@acme.com");
    assert.deepEqual(await sessionsOf(userId), []);
    await db.delete(usersTable).where(eq(usersTable.id, userId));
  }
});

test("someone promoted while their login link was opening gets no session", async () => {
  await pg.exec(`
    create function promote() returns trigger language plpgsql as $$
    begin
      insert into extension_user_grants (user_id, permission, granted_at)
      values (new.user_id, 'ext.hosting.support', now());
      return new;
    end $$;
    create trigger promote after insert on session for each row execute function promote();
  `);
  try {
    const browser = makeBrowser();
    assert.equal(
      (await open(browser, await loginLink())).to,
      "/login?link=expired",
    );
    assert.equal(await whoIsIn(browser), null);
    assert.deepEqual(await sessionsOf(CUSTOMER), []);
  } finally {
    await pg.exec("drop function promote() cascade");
  }
});

test("becoming staff ends the sessions a link opened, and only those", async () => {
  for (const promote of [
    () => saveUser(CUSTOMER, true),
    async () => {
      await grant(CUSTOMER);
      await saveUser(CUSTOMER, false);
    },
  ]) {
    const byLink = makeBrowser();
    await open(byLink, await loginLink());
    const byPassword = await signedIn(CUSTOMER);
    await saveUser(CUSTOMER, false);
    assert.equal(await whoIsIn(byLink), CUSTOMER, "an ordinary save keeps it");

    await promote();
    assert.equal(await whoIsIn(byLink), null);
    assert.equal(await whoIsIn(byPassword), CUSTOMER);
    await db.delete(sessionTable);
    await saveUser(CUSTOMER, false);
  }
});

test("a dead activation link is refused before the password is looked at", async () => {
  await assert.rejects(
    makeBrowser().visit(() => activate("nothing", "weak")),
    says("accountLinks.linkInvalid"),
  );
});

test("activating signs whoever else is in out of that browser", async () => {
  const { userId } = await pending();
  const token = await activationLink(userId);
  const browser = await signedIn(OTHER);
  await browser.visit(() => activate(token, CHOSEN));
  assert.equal(await whoIsIn(browser), userId);
  assert.deepEqual(await sessionsOf(OTHER), []);
});

test("a pending person's name is short, on one line and carries no web address", async () => {
  for (const name of [
    "a".repeat(101),
    "Ada\nYou won",
    "you won, claim at https://evil.example",
  ])
    await assert.rejects(
      staff(() => createPendingUser({ email: "x@x.io", name, locale: null })),
      says("accountLinks.nameInvalid"),
    );
  await staff(() =>
    createPendingUser({ email: "x@x.io", name: "a".repeat(100), locale: null }),
  );
});

test("two creations at once: the username is chosen again, the email is refused by name", async () => {
  const failOnce = (constraint: string) =>
    pg.exec(`
      create sequence clash_once;
      create function clash() returns trigger language plpgsql as $$
      begin
        if nextval('clash_once') = 1 then
          raise exception 'duplicate' using errcode = '23505', constraint = '${constraint}';
        end if;
        return new;
      end $$;
      create trigger clash before insert or update on users for each row execute function clash();
    `);
  const clear = () =>
    pg.exec("drop function clash() cascade; drop sequence clash_once");

  await failOnce("users_email_lower_uq");
  await assert.rejects(pending(), says("account.emailTaken")).finally(clear);
  await failOnce("users_username_uq");
  const { userId } = await pending().finally(clear);
  await failOnce("users_email_lower_uq");
  await assert
    .rejects(
      staff(() => changePendingEmail(userId, "b@acme.com")),
      says("account.emailTaken"),
    )
    .finally(clear);
});

test("with nobody to name in the activity, nothing is written or sent", async () => {
  await turnOnEmail();
  const { userId } = await pending();
  const live = await activationLink(userId);
  for (const call of [
    () => insertPendingUser({ email: "x@x.io", name: "X", locale: null }),
    () => makeActivationLink(userId),
    () => mailActivationLink(userId),
    () => writePendingEmail(userId, "x@x.io"),
    () => makeLoginLink(CUSTOMER, { teamId: TEAM_A }),
  ])
    await assert.rejects(
      makeBrowser().visit(call as () => Promise<unknown>),
      says("auth.unauthorized"),
    );
  assert.equal(mails.length, 0);
  assert.ok(await activationLinkInfo(live));
  assert.equal((await db.select().from(accountLinks)).length, 1);
  assert.equal(
    (await db.select().from(usersTable).where(eq(usersTable.email, "x@x.io")))
      .length,
    0,
  );
});

test("email changes only before activation", async () => {
  const { userId } = await pending();
  const old = await activationLink(userId);
  await assert.rejects(
    staff(() => changePendingEmail(userId, "nope")),
    says("account.emailInvalid"),
  );
  await assert.rejects(
    staff(() => changePendingEmail(userId, `${CUSTOMER}@example.io`)),
    says("account.emailTaken"),
  );
  assert.ok(await activationLinkInfo(old), "a refused change keeps the link");

  await staff(() => changePendingEmail(userId, " Ada@New.com"));
  assert.equal(
    await activationLinkInfo(old),
    null,
    "the link sent to the old address is dead",
  );
  const token = await activationLink(userId);
  assert.equal((await activationLinkInfo(token))!.email, "ada@new.com");
  await makeBrowser().visit(() => activate(token, CHOSEN));
  await assert.rejects(
    staff(() => changePendingEmail(userId, "late@acme.com")),
    says("accountLinks.emailLocked"),
  );
});

async function turnOnEmail() {
  await db.insert(instanceBranding).values({
    id: "default",
    senderName: "Acme",
    senderAddress: "hello@acme.com",
    updatedAt: nowIso(),
  });
  await loadBrand();
  await staff(() =>
    updateInstanceEmail({ provider: "resend", secret: "re_123" }),
  );
}

test("the activation email carries a working link, in the person's language", async () => {
  await turnOnEmail();
  const { userId } = await pending();
  await staff(() => sendActivationEmail(userId));
  assert.equal(mails.length, 1);
  assert.deepEqual([mails[0].to].flat(), ["ada@acme.com"]);
  assert.match(mails[0].subject, /password/);
  assert.match(mails[0].text, /Ciao Ada Lovelace/);
  const url = /https:\S+\/activate\/[\w-]+/.exec(mails[0].text)![0];
  assert.ok(await activationLinkInfo(tokenOf(url)));

  await staff(() =>
    sendActivationEmail(userId, { subject: "Your server", text: "Hi there" }),
  );
  assert.equal(mails[1].subject, "Your server");
  assert.match(mails[1].text, /^Hi there\n\nhttps:\S+\/activate\/[\w-]+/);
});

test("the ungated twins work for a caller with its own gate, and still refuse staff", async () => {
  await turnOnEmail();
  await as(CUSTOMER, TEAM_A, async () => {
    const { userId } = await insertPendingUser({
      email: "ada@acme.com",
      name: "Ada",
      locale: null,
    });
    const first = tokenOf((await makeActivationLink(userId)).url);
    assert.ok(await activationLinkInfo(first));
    await writePendingEmail(userId, "ada@new.com");
    assert.equal(await activationLinkInfo(first), null);
    const { expiresAt } = await mailActivationLink(userId);
    assert.deepEqual([mails[0].to].flat(), ["ada@new.com"]);
    assert.ok(Date.parse(expiresAt) > Date.now());
    assert.ok((await makeLoginLink(OTHER, { teamId: TEAM_A })).url);
    await assert.rejects(
      makeLoginLink(STAFF, { teamId: TEAM_B }),
      says("accountLinks.staff"),
    );
  });
});

test("staff see why an activation email did not leave", async () => {
  const { userId } = await pending();
  await assert.rejects(
    staff(() => sendActivationEmail(userId)),
    says("instance.email.off"),
  );
  await turnOnEmail();
  mailWorks = false;
  await assert.rejects(staff(() => sendActivationEmail(userId)));
  mailWorks = true;
  await assert.rejects(
    staff(() => sendActivationEmail(CUSTOMER)),
    says("accountLinks.alreadyActive"),
  );
  assert.equal(mails.length, 0);
});

test("login link refused for an instance admin", async () => {
  await assert.rejects(
    staff(() => issueLoginLink(STAFF, { teamId: TEAM_B })),
    says("accountLinks.staff"),
  );
});

const grant = (userId: string) =>
  db.insert(extensionUserGrants).values({
    userId,
    permission: "ext.hosting.support",
    grantedAt: nowIso(),
  });

test("login link refused for a user with an extension_user_grants row", async () => {
  await grant(CUSTOMER);
  await assert.rejects(
    staff(() => issueLoginLink(CUSTOMER, { teamId: TEAM_A })),
    says("accountLinks.staff"),
  );
});

test("someone made staff after the link was made is refused when it opens", async () => {
  for (const promote of [
    () => grant(CUSTOMER),
    () =>
      db
        .update(usersTable)
        .set({ isInstanceAdmin: true })
        .where(eq(usersTable.id, CUSTOMER)),
  ]) {
    await db.delete(extensionUserGrants);
    const token = await loginLink();
    await promote();
    const browser = makeBrowser();
    assert.equal((await open(browser, token)).to, "/login?link=expired");
    assert.equal(await whoIsIn(browser), null);
    assert.deepEqual(await sessionsOf(CUSTOMER), []);
  }
});

test("login link works once and expires after 2 minutes", async () => {
  const { url, expiresAt } = await staff(() =>
    issueLoginLink(CUSTOMER, { teamId: TEAM_A }),
  );
  assert.match(
    url,
    /^https:\/\/deplo\.example\.com\/api\/login-link\/[\w-]{20,}$/,
  );
  const seconds = (Date.parse(expiresAt) - Date.now()) / 1000;
  assert.ok(seconds > 110 && seconds <= 120, String(seconds));

  const browser = makeBrowser();
  assert.deepEqual(await open(browser, tokenOf(url)), {
    status: 303,
    to: "/alpha",
  });
  assert.equal(await whoIsIn(browser), CUSTOMER);

  const second = makeBrowser();
  assert.equal((await open(second, tokenOf(url))).to, "/login?link=expired");
  assert.equal(await whoIsIn(second), null);

  const late = await loginLink();
  await expire();
  assert.equal((await open(second, late)).to, "/login?link=expired");
  assert.equal(await whoIsIn(second), null);
});

test("two browsers opening one login link at once: only one gets in", async () => {
  const token = await loginLink();
  const opened = await Promise.all([
    open(makeBrowser(), token),
    open(makeBrowser(), token),
  ]);
  assert.deepEqual(opened.map((o) => o.to).sort(), [
    "/alpha",
    "/login?link=expired",
  ]);
  assert.equal((await sessionsOf(CUSTOMER)).length, 1);
});

test("a link session writes an IPv6 address the way a password sign-in does", async () => {
  const at = () => makeBrowser(PANEL, "2001:db8:1:2:3:4:5:6");
  await signedIn(CUSTOMER, at());
  await open(at(), await loginLink());
  const [a, b] = await sessionsOf(CUSTOMER);
  assert.equal(a.ipAddress, b.ipAddress);
  assert.match(a.ipAddress!, /^2001:0?db8:/);
});

test("the session keeps the browser's address, device and usual length", async () => {
  await open(makeBrowser(), await loginLink());
  const [row] = await sessionsOf(CUSTOMER);
  assert.equal(row.ipAddress, BROWSER_IP);
  assert.equal(row.userAgent, BROWSER_AGENT);
  const days = (row.expiresAt.getTime() - Date.now()) / 86_400_000;
  assert.ok(days > 6.99 && days <= 7, String(days));
});

test("a login link opens an App's page", async () => {
  await seedServer(db);
  await seedApp(db, { id: "prj_1", slug: "web", teamId: TEAM_A });
  const token = await loginLink(CUSTOMER, { appId: "prj_1" });
  assert.equal((await open(makeBrowser(), token)).to, "/alpha/apps/web");
});

test("a login link only leads to a team its person is in", async () => {
  await assert.rejects(
    staff(() => issueLoginLink(CUSTOMER, { teamId: TEAM_B })),
    says("accountLinks.notMember"),
  );
  await assert.rejects(
    staff(() => issueLoginLink(CUSTOMER, { appId: "prj_gone" })),
    says("apps.notFound"),
  );
  await assert.rejects(
    staff(() => issueLoginLink("user_nobody", { teamId: TEAM_A })),
    says("account.userNotFound"),
  );
});

test("a HEAD request does not spend the login link", async () => {
  const token = await loginLink();
  const res = await route.HEAD();
  assert.equal(res.status, 204);
  assert.equal((await open(makeBrowser(), token)).to, "/alpha");
});

test("login link refused for a suspended user", async () => {
  const suspend = (suspended: boolean) =>
    db.update(usersTable).set({ suspended }).where(eq(usersTable.id, CUSTOMER));
  await suspend(true);
  await assert.rejects(
    staff(() => issueLoginLink(CUSTOMER, { teamId: TEAM_A })),
    says("auth.signIn.suspended"),
  );
  await suspend(false);
  const token = await loginLink();
  await suspend(true);
  const browser = makeBrowser();
  assert.equal((await open(browser, token)).to, "/login?link=suspended");
  assert.deepEqual(await sessionsOf(CUSTOMER), []);
});

test("the same customer already signed in goes straight in: no new session, no code", async () => {
  const { totpUri } = await enrol(CUSTOMER);
  const browser = makeBrowser();
  await open(browser, await loginLink());
  await sendCode(browser, await codeFor(totpUri));
  assert.equal(await whoIsIn(browser), CUSTOMER);
  assert.equal((await sessionsOf(CUSTOMER)).length, 1);

  const token = await loginLink();
  assert.equal((await open(browser, token)).to, "/alpha");
  assert.equal(await whoIsIn(browser), CUSTOMER);
  assert.equal((await sessionsOf(CUSTOMER)).length, 1);
  assert.equal(
    (await open(makeBrowser(), token)).to,
    "/login?link=expired",
    "opening it spent it",
  );
});

test("another person signed in is signed out of that browser first", async () => {
  const browser = await signedIn(OTHER);
  assert.equal(
    (await open(browser, await loginLink())).to,
    "/alpha?link=switched",
    "the page it opens says who is in now",
  );
  assert.equal(await whoIsIn(browser), CUSTOMER);
  assert.deepEqual(await sessionsOf(OTHER), []);
});

test("a refused link leaves whoever is signed in where they are", async () => {
  const browser = await signedIn(OTHER);
  assert.equal((await open(browser, "nothing")).to, "/?link=expired");
  assert.equal(await whoIsIn(browser), OTHER);
});

test("login link for a user with 2FA opens no session before the code", async () => {
  const { totpUri } = await enrol(CUSTOMER);
  await seedServer(db);
  await seedApp(db, { id: "prj_1", slug: "web", teamId: TEAM_A });
  const browser = makeBrowser();
  assert.equal(
    (await open(browser, await loginLink(CUSTOMER, { appId: "prj_1" }))).to,
    "/login?link=code&next=%2Falpha%2Fapps%2Fweb",
  );
  assert.equal(await whoIsIn(browser), null);
  assert.deepEqual(await sessionsOf(CUSTOMER), []);

  const wrong = await sendCode(browser, "000000");
  assert.ok(wrong.errors);
  assert.deepEqual(await sessionsOf(CUSTOMER), []);

  const right = await sendCode(browser, await codeFor(totpUri));
  assert.equal(right.errors, undefined);
  assert.equal(await whoIsIn(browser), CUSTOMER);
  const [row] = await sessionsOf(CUSTOMER);
  assert.equal(row.ipAddress, BROWSER_IP);
  assert.equal(row.userAgent, BROWSER_AGENT);
});

test("a guess the limit refuses still counts towards the failed sign-in alert", async () => {
  await enrol(CUSTOMER);
  const browser = makeBrowser();
  await open(browser, await loginLink());
  for (let i = 0; i < 5; i++) await sendCode(browser, "000000");
  const refused = await sendCode(browser, "000000");
  assert.match(refused.errors![0].message, /^Too many attempts/);
  const [customer] = await db
    .select({ email: usersTable.email })
    .from(usersTable)
    .where(eq(usersTable.id, CUSTOMER));
  const [counted] = await db
    .select({ count: rateLimits.count })
    .from(rateLimits)
    .where(eq(rateLimits.key, `failed-login:${customer.email}`));
  assert.equal(counted.count, 6, "one more than the five that stay silent");
});

test("with another person signed in, the code is asked of the link's customer", async () => {
  const { totpUri } = await enrol(CUSTOMER);
  const browser = await signedIn(OTHER);
  const { to } = await open(browser, await loginLink());
  assert.equal(to, "/login?link=code&next=%2Falpha%3Flink%3Dswitched");
  assert.equal(await whoIsIn(browser), null);
  await sendCode(browser, await codeFor(totpUri));
  assert.equal(await whoIsIn(browser), CUSTOMER);
});

test("suspended between the link and the code: refused, no session", async () => {
  const { totpUri } = await enrol(CUSTOMER);
  const browser = makeBrowser();
  await open(browser, await loginLink());
  await db
    .update(usersTable)
    .set({ suspended: true })
    .where(eq(usersTable.id, CUSTOMER));
  const res = await sendCode(browser, await codeFor(totpUri));
  assert.match(res.errors![0].message, /suspended/);
  assert.deepEqual(await sessionsOf(CUSTOMER), []);
});

test("a recovery code finishes a login link once", async () => {
  const { recoveryCodes } = await enrol(CUSTOMER);
  const use = async () => {
    const browser = makeBrowser();
    await open(browser, await loginLink());
    await mutate(
      browser,
      `mutation ($code: String!) { verifyTwoFactorLogin(code: $code, recoveryCode: true) { viewer { id } } }`,
      { code: recoveryCodes[0] },
    );
    return whoIsIn(browser);
  };
  assert.equal(await use(), CUSTOMER);
  assert.equal(await use(), null);
});

test("a customer with only a passkey is sent to use it, and gets no session", async () => {
  await addPasskey(CUSTOMER);
  const browser = await signedIn(OTHER);
  assert.equal(
    (await open(browser, await loginLink())).to,
    "/login?link=passkey&next=%2Falpha%3Flink%3Dswitched",
  );
  assert.equal(await whoIsIn(browser), null);
  assert.deepEqual(await sessionsOf(CUSTOMER), []);
});

test("a customer with no password gets in, and is told to choose one where it is asked", async () => {
  const { userId } = await pending();
  await db.insert(memberships).values({
    id: "mem_ada",
    userId,
    teamId: TEAM_A,
    role: "member",
    createdAt: nowIso(),
  });
  const browser = makeBrowser();
  await open(browser, await loginLink(userId));
  assert.equal(await whoIsIn(browser), userId);
  for (const call of [
    () => updateEmail({ email: "x@x.io", currentPassword: "guess" }),
    () => changePassword({ currentPassword: "guess", newPassword: CHOSEN }),
    () => startTwoFactorEnrolment("guess"),
  ])
    await assert.rejects(
      browser.visit(call as () => Promise<unknown>),
      says("account.passwordMissing"),
    );
});

test("over plain http the link still signs in", async () => {
  const browser = makeBrowser("http://203.0.113.9:3000");
  await open(browser, await loginLink());
  assert.equal(await whoIsIn(browser), CUSTOMER);
  assert.ok([...browser.jar.keys()].every((k) => !k.startsWith("__Secure-")));
});

test("startSessionForUser itself refuses staff and a suspended person", async () => {
  const browser = makeBrowser();
  await assert.rejects(
    browser.visit(() => startSessionForUser(STAFF)),
    says("accountLinks.staff"),
  );
  await db
    .update(usersTable)
    .set({ suspended: true })
    .where(eq(usersTable.id, CUSTOMER));
  await assert.rejects(
    browser.visit(() => startSessionForUser(CUSTOMER)),
    says("auth.signIn.suspended"),
  );
  assert.deepEqual(await db.select().from(sessionTable), []);
});

test("tokens are stored hashed", async () => {
  const { userId } = await pending();
  const tokens = [await activationLink(userId), await loginLink()];
  const rows = await db.select().from(accountLinks);
  assert.deepEqual(
    rows.map((r) => r.tokenHash).sort(),
    tokens.map(sha256Hex).sort(),
  );
  for (const token of tokens)
    assert.ok(!JSON.stringify(rows).includes(token), "never the raw token");
});

test("a kind of link never does the other's job", async () => {
  const { userId } = await pending();
  const activation = await activationLink(userId);
  assert.equal(
    (await open(makeBrowser(), activation)).to,
    "/login?link=expired",
  );
  assert.ok(await activationLinkInfo(activation));
  await db.delete(accountTable).where(eq(accountTable.userId, CUSTOMER));
  await assert.rejects(
    makeBrowser().visit(async () => activate(await loginLink(), CHOSEN)),
    says("accountLinks.linkInvalid"),
  );
});

test("spent login links do not pile up", async () => {
  await open(makeBrowser(), await loginLink());
  await loginLink();
  await loginLink();
  assert.equal((await db.select().from(accountLinks)).length, 2);
});

test("opening links is limited per address", async () => {
  const browser = makeBrowser();
  for (let i = 0; i < 20; i++) await open(browser, "guess");
  const token = await loginLink();
  assert.equal((await open(browser, token)).to, "/login?link=busy");
  assert.equal(await whoIsIn(browser), null);
});

test("while a Deplo is being copied here a login link waits, unspent", async () => {
  const token = await loginLink();
  await db.insert(deploMoves).values({
    id: "dmv_1",
    side: "target",
    state: "copying",
    peerUrl: "https://old.example.com",
    startedBy: STAFF,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  } as typeof deploMoves.$inferInsert);
  invalidateFrozen();
  assert.equal((await open(makeBrowser(), token)).status, 503);
  await db.delete(deploMoves);
  invalidateFrozen();
  assert.equal((await open(makeBrowser(), token)).to, "/alpha");
});

test("what staff do is in the activity: the team's when there is one", async () => {
  const { userId } = await pending();
  await activationLink(userId);
  await staff(() => changePendingEmail(userId, "ada@new.com"));
  await loginLink();
  const rows = await db.select().from(activities).orderBy(activities.seq);
  assert.deepEqual(
    rows.map((r) => [r.type, r.messageKey, r.teamId]),
    [
      ["instance", "instance.userCreated", null],
      ["instance", "instance.activationLink", null],
      ["instance", "instance.pendingEmail", null],
      ["instance", "instance.loginLink", TEAM_A],
    ],
  );
  assert.ok(rows.every((r) => r.actor === STAFF));
});
