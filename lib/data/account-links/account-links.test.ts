import { test } from "node:test";
import assert from "node:assert/strict";

import { eq } from "drizzle-orm";
import {
  account as accountTable,
  session as sessionTable,
} from "../../db/schema/auth";
import { accountLinks } from "../../db/schema/control-plane/account-links";
import { activities } from "../../db/schema/control-plane/activity";
import { instanceBranding } from "../../db/schema/control-plane/instance";
import { users as usersTable } from "../../db/schema/control-plane/identity";
import { makeBrowser } from "../../auth/browser-test-helpers";
import { verifyUserPassword } from "../../auth/password-credential";
import { login } from "../../auth/sign-in";
import { sha256Hex } from "../../crypto";
import { nowIso } from "../../ids";
import { TEAM_A, TEAM_B } from "../identity-test-helpers";
import { updateInstanceEmail } from "../instance-settings/instance-email";
import { loadBrand } from "../branding/store";
import { updateUserAdmin } from "../members/instance-users";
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
import {
  Browser,
  CHOSEN,
  CUSTOMER,
  OTHER,
  STAFF,
  accountLinksFixture,
  as,
  db,
  expire,
  fake,
  grant,
  loginLink,
  mails,
  mutate,
  open,
  pending,
  pg,
  says,
  sessionsOf,
  signedIn,
  staff,
  tokenOf,
  whoIsIn,
} from "./account-links-test-helpers";

accountLinksFixture();

const activationLink = async (userId: string) =>
  tokenOf((await staff(() => issueActivationLink(userId))).url);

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
  fake.mailWorks = false;
  await assert.rejects(staff(() => sendActivationEmail(userId)));
  fake.mailWorks = true;
  await assert.rejects(
    staff(() => sendActivationEmail(CUSTOMER)),
    says("accountLinks.alreadyActive"),
  );
  assert.equal(mails.length, 0);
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
