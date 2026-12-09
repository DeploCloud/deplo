import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb, getDb } from "../../db/client";
import {
  memberships,
  teamRoles,
} from "../../db/schema/control-plane/access-control";
import { users } from "../../db/schema/control-plane/identity";
import { passkey, session } from "../../db/schema/auth";
import { runWithIdentity } from "../../auth/request-context";
import { setStoredPublicBaseUrl } from "../../public-url";
import { membersWithoutTwoFactor } from "../teams";
import {
  seedIdentity,
  TEAM_A,
  TEAM_B,
  TRUNCATE_IDENTITY,
  USER_1,
} from "../identity-test-helpers";
import {
  assertActorCanMandateTwoFactor,
  assertNameFree,
  cleanRoleName,
} from "./role-guards";
import { withinActor } from "./member-capabilities";
import { runWithLocale } from "../../i18n/request-locale";
import type { Membership } from "../../types/identity";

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
  await pg.exec(TRUNCATE_IDENTITY);
  await seedIdentity(db);
  const role = (id: string, teamId: string, name: string) => ({
    id,
    teamId,
    builtinKey: null,
    name,
    description: null,
    requireTwoFactor: false,
    scoped: false,
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  await db
    .insert(teamRoles)
    .values([
      role("role_deploy", TEAM_A, "Deployer"),
      role("role_other", TEAM_A, "Viewer plus"),
      role("role_ops", TEAM_B, "Ops"),
    ]);
});

test("an actor without two-factor cannot mandate it on a role they hold themselves", async () => {
  await db
    .update(memberships)
    .set({ roleId: "role_deploy" })
    .where(eq(memberships.userId, USER_1));

  await assert.rejects(
    () => assertActorCanMandateTwoFactor(USER_1, "role_deploy"),
    /turn on two-factor authentication for your own account first/,
  );
  await assertActorCanMandateTwoFactor(USER_1, "role_other");

  await db
    .update(users)
    .set({ twoFactorEnabled: true })
    .where(eq(users.id, USER_1));
  await assertActorCanMandateTwoFactor(USER_1, "role_deploy");
});

test("a passkey counts as the second factor, the way the member gate counts it", async () => {
  setStoredPublicBaseUrl("https://deplo.example.com");
  try {
    await db
      .update(memberships)
      .set({ roleId: "role_deploy" })
      .where(eq(memberships.userId, USER_1));
    await db.insert(passkey).values({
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
      await db.insert(session).values({
        id: `ses-${authMethod}`,
        userId: USER_1,
        token: `tok-${authMethod}`,
        expiresAt: new Date(Date.now() + 3600_000),
        authMethod,
      });
    const inSession = <T>(sessionId: string, fn: () => Promise<T>) =>
      runWithIdentity({ userId: USER_1, teamId: TEAM_A, sessionId }, fn);

    await assert.rejects(
      () =>
        inSession("ses-null", () =>
          assertActorCanMandateTwoFactor(USER_1, "role_deploy"),
        ),
      /your own account first/,
      "a password sign-in would be locked out by its own mandate",
    );
    await inSession("ses-passkey", () =>
      assertActorCanMandateTwoFactor(USER_1, "role_deploy"),
    );
    const { without, total } = await inSession("ses-null", () =>
      membersWithoutTwoFactor(),
    );
    assert.equal(
      total - without,
      1,
      "the passkey holder is counted as covered",
    );
  } finally {
    setStoredPublicBaseUrl(null);
  }
});

test("a role name clashes with another role of the same team, whatever its case", async () => {
  const free = (teamId: string, name: string, except: string | null) =>
    getDb().transaction((tx) => assertNameFree(tx, teamId, name, except));

  await assert.rejects(
    () => free(TEAM_A, "deployer", null),
    /already has a role called/,
  );
  await assert.rejects(
    () => free(TEAM_A, "DEPLOYER", "role_other"),
    /already has a role called/,
  );
  await free(TEAM_A, "DEPLOYER", "role_deploy");
  await free(TEAM_A, "Ops", null);
});

test("a role refusal reads in the panel's language and keeps English as its message", () => {
  runWithLocale("it", () => {
    assert.throws(() => cleanRoleName(" "), {
      message: "Give the role a name",
      localized: "Dai un nome al ruolo",
    });
    const actor = { capabilities: ["view"] } as unknown as Membership;
    assert.throws(() => withinActor(["deploy_apps"], actor, "token"), {
      name: "UserError",
      message:
        "You can only give a token permissions you hold yourself: deploy apps",
      localized:
        "Puoi dare a un token solo i permessi che hai anche tu: Fare il deploy delle App",
    });
  });
});
