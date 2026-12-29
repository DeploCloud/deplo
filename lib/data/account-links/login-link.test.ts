import { test } from "node:test";
import assert from "node:assert/strict";

import { eq } from "drizzle-orm";
import {
  passkey as passkeyTable,
  session as sessionTable,
} from "../../db/schema/auth";
import { accountLinks } from "../../db/schema/control-plane/account-links";
import { deploMoves } from "../../db/schema/control-plane/deplo-move";
import { extensionUserGrants } from "../../db/schema/control-plane/extensions";
import { rateLimits } from "../../db/schema/control-plane/instance";
import { users as usersTable } from "../../db/schema/control-plane/identity";
import { memberships } from "../../db/schema/control-plane/access-control";
import {
  BROWSER_AGENT,
  BROWSER_IP,
  makeBrowser,
} from "../../auth/browser-test-helpers";
import { startSessionForUser } from "../../auth/sign-in";
import { nowIso } from "../../ids";
import { changePassword, updateEmail } from "../account";
import { seedApp, seedServer } from "../app-graph-test-helpers";
import { invalidateFrozen } from "../deplo-move/freeze";
import { TEAM_A, TEAM_B } from "../identity-test-helpers";
import {
  confirmTwoFactorEnrolment,
  startTwoFactorEnrolment,
} from "../account/two-factor";
import { issueLoginLink } from "./login-link";
import * as route from "@/app/api/login-link/[token]/route";
import {
  Browser,
  CHOSEN,
  CUSTOMER,
  OTHER,
  PANEL,
  PASSWORD,
  STAFF,
  accountLinksFixture,
  db,
  expire,
  grant,
  loginLink,
  mutate,
  open,
  pending,
  says,
  sessionsOf,
  signedIn,
  staff,
  tokenOf,
  whoIsIn,
} from "./account-links-test-helpers";

accountLinksFixture();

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
const sendCode = (browser: Browser, code: string) =>
  mutate(
    browser,
    `mutation ($code: String!) { verifyTwoFactorLogin(code: $code) { viewer { id } } }`,
    { code },
  );

test("login link refused for an instance admin", async () => {
  await assert.rejects(
    staff(() => issueLoginLink(STAFF, { teamId: TEAM_B })),
    says("accountLinks.staff"),
  );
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
