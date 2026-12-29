import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import {
  passkey as passkeyTable,
  session as sessionTable,
  twoFactor as twoFactorTable,
} from "../../db/schema/auth";
import { setStoredPublicBaseUrl } from "../../public-url";
import {
  users as usersTable,
  teams as teamsTable,
} from "../../db/schema/control-plane/identity";
import { runWithIdentity } from "../../auth/request-context";
import { seedIdentity, TEAM_A, USER_1 } from "../identity-test-helpers";
import { requireAuth } from "../../auth/better-auth";
import { setUserPassword } from "../../auth/password-credential";
import {
  disableTwoFactor,
  regenerateRecoveryCodes,
  startTwoFactorEnrolment,
} from "./two-factor";
import { resetUserTwoFactor } from "../members/instance-users";
import {
  DEFAULT_BRAND,
  setCurrentBrand,
  __resetBrandForTest,
} from "../../branding/current";

let db: TestDb;
let pg: PGlite;

const USER_2 = "user_2";
const PASSWORD = "correct-horse-battery";

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(
    `truncate table passkey, two_factor, session, account, memberships, users, teams, instance_settings, rate_limits restart identity cascade;`,
  );
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: USER_2, teamId: TEAM_A, role: "member" },
    ],
  });
  await setUserPassword(USER_1, PASSWORD);
});

const asUser = <T>(userId: string, fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId, teamId: TEAM_A }, fn);

async function seedTwoFactor(userId: string) {
  await db
    .update(usersTable)
    .set({ twoFactorEnabled: true })
    .where(eq(usersTable.id, userId));
  await db.insert(twoFactorTable).values({
    id: `tf-${userId}`,
    userId,
    secret: "ciphertext",
    backupCodes: "ciphertext",
    verified: true,
  });
}

async function overHttp(path: string, body: unknown) {
  return requireAuth().handler(
    new Request(`http://localhost/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

for (const path of [
  "/two-factor/enable",
  "/two-factor/disable",
  "/two-factor/generate-backup-codes",
]) {
  test(`${path} is refused over HTTP`, async () => {
    const res = await overHttp(path, { password: PASSWORD });
    assert.equal(
      res.status,
      403,
      "the plugin's password-only endpoint must not be reachable from a browser",
    );
  });
}

test("the gate leaves the rest of Better Auth alone", async () => {
  const res = await requireAuth().handler(
    new Request("http://localhost/api/auth/get-session", { method: "GET" }),
  );
  assert.notEqual(res.status, 403, "get-session still reaches its own handler");
});

test("the authenticator app and the passkey carry the brand, not Deplo", async () => {
  setCurrentBrand({ ...DEFAULT_BRAND, name: "Acme Cloud" });
  try {
    const { options } = requireAuth();
    assert.equal(options.appName, "Acme Cloud", "the TOTP issuer");
    const passkey = options.plugins?.find((p) => p.id === "passkey") as
      { options?: { rpName?: string } } | undefined;
    assert.equal(passkey?.options?.rpName, "Acme Cloud");
  } finally {
    __resetBrandForTest();
  }
});

test("enrolment is refused when two-factor is already on", async () => {
  await seedTwoFactor(USER_1);
  await assert.rejects(
    () => asUser(USER_1, () => startTwoFactorEnrolment(PASSWORD)),
    /already on/,
    "re-enrolling would swap the secret without ever asking for a code",
  );
});

test("a wrong password never reaches the code check", async () => {
  await seedTwoFactor(USER_1);
  await assert.rejects(
    () =>
      asUser(USER_1, () =>
        disableTwoFactor({ password: "not-it", code: "000000" }),
      ),
    /password is not correct/,
  );
  const [row] = await db
    .select()
    .from(twoFactorTable)
    .where(eq(twoFactorTable.userId, USER_1));
  assert.ok(row, "the enrolment is still there");
});

test("a team 2FA mandate refuses the disable server-side, not just in the UI", async () => {
  await seedTwoFactor(USER_1);
  await db
    .update(teamsTable)
    .set({ requireTwoFactor: true })
    .where(eq(teamsTable.id, TEAM_A));
  await assert.rejects(
    () =>
      asUser(USER_1, () =>
        disableTwoFactor({ password: PASSWORD, code: "000000" }),
      ),
    /requires two-factor/,
  );
});

test("regenerating recovery codes needs a code, not just the password", async () => {
  await seedTwoFactor(USER_1);
  await assert.rejects(
    () =>
      asUser(USER_1, () =>
        regenerateRecoveryCodes({ password: PASSWORD, code: "000000" }),
      ),
    (e: Error) => !/password/.test(e.message),
    "a valid password alone must not mint a fresh set of bypass codes",
  );
});

test("an admin cannot reset their own two-factor", async () => {
  await db
    .update(usersTable)
    .set({ isInstanceAdmin: true })
    .where(eq(usersTable.id, USER_1));
  await seedTwoFactor(USER_1);
  await assert.rejects(
    () => asUser(USER_1, () => resetUserTwoFactor(USER_1)),
    /your own two-factor/,
    "self-reset is the password-only disable this whole module forbids",
  );
});

test("an admin resets someone else's, and only the enrolment goes", async () => {
  await db
    .update(usersTable)
    .set({ isInstanceAdmin: true })
    .where(eq(usersTable.id, USER_1));
  await seedTwoFactor(USER_2);
  await asUser(USER_1, () => resetUserTwoFactor(USER_2));

  const rows = await db
    .select()
    .from(twoFactorTable)
    .where(eq(twoFactorTable.userId, USER_2));
  assert.equal(rows.length, 0, "the enrolment row is gone");
  const [user] = await db
    .select({ enabled: usersTable.twoFactorEnabled })
    .from(usersTable)
    .where(eq(usersTable.id, USER_2));
  assert.equal(user?.enabled, false, "and the flag with it");
});

test("resetting an account that has no two-factor is refused, not a silent no-op", async () => {
  await db
    .update(usersTable)
    .set({ isInstanceAdmin: true })
    .where(eq(usersTable.id, USER_1));
  await assert.rejects(
    () => asUser(USER_1, () => resetUserTwoFactor(USER_2)),
    /does not have two-factor/,
  );
});

test("a non-admin cannot reset anyone", async () => {
  await seedTwoFactor(USER_1);
  await assert.rejects(() => asUser(USER_2, () => resetUserTwoFactor(USER_1)));
});

test("an account with a passkey enrols an app only from a passkey sign-in", async () => {
  setStoredPublicBaseUrl("https://deplo.example.com");
  const api = requireAuth().api as unknown as Record<string, unknown>;
  const real = api.enableTwoFactor;
  let minted = 0;
  api.enableTwoFactor = async () => {
    minted++;
    return { method: "totp", totpURI: "otpauth://totp/x", backupCodes: [] };
  };
  try {
    await db.insert(passkeyTable).values({
      id: "pk-1",
      name: "Laptop",
      userId: USER_1,
      publicKey: "cHVibGljLWtleQ",
      credentialID: "cred-pk-1",
      counter: 0,
      deviceType: "singleDevice",
      backedUp: false,
      transports: "internal",
      createdAt: new Date(),
      rpId: "deplo.example.com",
    });
    for (const authMethod of [null, "passkey"])
      await db.insert(sessionTable).values({
        id: `ses-${authMethod}`,
        userId: USER_1,
        token: `tok-${authMethod}`,
        expiresAt: new Date(Date.now() + 3600_000),
        authMethod,
      });
    const inSession = (sessionId: string) =>
      runWithIdentity({ userId: USER_1, teamId: TEAM_A, sessionId }, () =>
        startTwoFactorEnrolment(PASSWORD),
      );
    await assert.rejects(() => inSession("ses-null"), /passkey first/);
    assert.equal(minted, 0, "the password alone must not mint the secret");
    await inSession("ses-passkey");
    assert.equal(minted, 1);
  } finally {
    api.enableTwoFactor = real;
    setStoredPublicBaseUrl(null);
  }
});
