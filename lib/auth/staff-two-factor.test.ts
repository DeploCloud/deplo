import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, truncateAll, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { passkey, session } from "../db/schema/auth";
import { extensionUserGrants } from "../db/schema/control-plane/extensions";
import { seedIdentity, TEAM_A, USER_1 } from "../data/identity-test-helpers";
import { instanceProfile, writeProfileAtBoot } from "../data/hosting/profile";
import {
  canConfigureTraefik,
  canExposePorts,
  isInstanceAdmin,
  requireInstanceAdmin,
  storedInstanceAdmin,
  userMayConfigureTraefik,
  userMayReachHost,
} from "../membership";
import { setExperimentalFeatures } from "../data/experimental-features/settings";
import { setStoredPublicBaseUrl } from "../public-url";
import { UserError } from "../i18n/user-error";
import { runWithIdentity } from "./request-context";
import {
  adminAwaitingTwoFactor,
  isStaffUser,
  staffNeedsTwoFactor,
} from "./staff-two-factor";

const GRANTED = "user_granted";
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

const as = <T>(fn: () => Promise<T>, sessionId?: string) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A, sessionId }, fn);

const asAdmin = () => as(requireInstanceAdmin);

const refusedFor2fa = (e: unknown) =>
  e instanceof UserError && e.key === "access.staffTwoFactor";

const withAdminToken = <T>(fn: () => Promise<T>) =>
  runWithIdentity(
    {
      userId: USER_1,
      teamId: TEAM_A,
      token: {
        id: "tok",
        capabilities: [],
        scope: null,
        instanceAdmin: true,
      },
    },
    fn,
  );

// Every door an instance admin's power comes through, outside requireInstanceAdmin.
const powers = () =>
  as(async () => ({
    admin: await isInstanceAdmin(),
    stored: await storedInstanceAdmin(USER_1),
    ports: await canExposePorts(),
    hostAtDeploy: await userMayReachHost(USER_1),
    traefik: await canConfigureTraefik(),
    traefikAtDeploy: await userMayConfigureTraefik(USER_1),
  }));

const all = (on: boolean) => ({
  admin: on,
  stored: on,
  ports: on,
  hostAtDeploy: on,
  traefik: on,
  traefikAtDeploy: on,
});

async function seedPasskey() {
  await db.insert(passkey).values({
    id: "pk",
    name: "device",
    userId: USER_1,
    publicKey: "cHVibGljLWtleQ",
    credentialID: "cred",
    counter: 0,
    deviceType: "singleDevice",
    backedUp: false,
    createdAt: new Date(),
    rpId: "deplo.example.com",
  });
}

async function seedSession(id: string, authMethod: string) {
  await db.insert(session).values({
    id,
    token: id,
    userId: USER_1,
    authMethod,
    expiresAt: new Date(Date.now() + 60_000),
    createdAt: new Date(),
    updatedAt: new Date(),
  });
}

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
  await assert.rejects(asAdmin(), refusedFor2fa);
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

test("standard profile: an admin without 2FA keeps every power", async () => {
  await seed("standard");
  assert.deepEqual(await powers(), all(true));
  await withAdminToken(requireInstanceAdmin);
});

test("hosting: an admin without 2FA counts as no admin anywhere", async () => {
  await seed("hosting");
  assert.deepEqual(await powers(), all(false));
  await assert.rejects(
    as(() => setExperimentalFeatures(false)),
    refusedFor2fa,
  );
  await enrol(USER_1);
  // In hosting a port follows the team's address, not the person: this team has none.
  assert.deepEqual(await powers(), { ...all(true), ports: false });
});

test("hosting: an instance-admin token follows its owner's second factor", async () => {
  await seed("hosting");
  await assert.rejects(withAdminToken(requireInstanceAdmin), refusedFor2fa);
  assert.equal(await withAdminToken(isInstanceAdmin), false);
  await enrol(USER_1);
  assert.equal(await withAdminToken(isInstanceAdmin), true);
});

test("hosting: a passkey counts as it does for a team's mandate", async () => {
  await seed("hosting");
  await seedPasskey();
  await seedSession("s_passkey", "passkey");
  await seedSession("s_password", "password");
  assert.equal(await as(isInstanceAdmin, "s_passkey"), true);
  await as(requireInstanceAdmin, "s_passkey");
  assert.equal(await as(isInstanceAdmin, "s_password"), false);
  await assert.rejects(as(requireInstanceAdmin, "s_password"), refusedFor2fa);
  // Someone else's sign-in says nothing about this person's: the stored passkey stands.
  assert.equal(await staffNeedsTwoFactor(USER_1), false);
  await withAdminToken(requireInstanceAdmin);
});

test("standard profile: the lock screen check reads no admin row", async () => {
  await seed("standard");
  await instanceProfile();
  __setTestDb(
    new Proxy({} as TestDb, {
      get: () => assert.fail("a standard Deplo must not query here"),
    }),
  );
  try {
    assert.equal(await adminAwaitingTwoFactor(USER_1), false);
  } finally {
    __setTestDb(db);
  }
});
