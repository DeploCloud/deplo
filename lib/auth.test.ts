import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "./db/test-harness";
import { __setTestDb, __resetTestDb, getDb } from "./db/client";
import {
  memberships as membershipsTable,
  membershipCapabilities as membershipCapabilitiesTable,
} from "./db/schema/control-plane/access-control";
import {
  registrationLinks as registrationLinksTable,
  teams as teamsTable,
  users as usersTable,
} from "./db/schema/control-plane/identity";
import { instanceSettings as instanceSettingsTable } from "./db/schema/control-plane/instance";
import { account as accountTable } from "./db/schema/auth";
import { eq } from "drizzle-orm";
import { verifyPassword } from "./crypto";
import { runWithIdentity } from "./auth/request-context";
import {
  createAccountWithTeam,
  createAccountWithTeams,
} from "./auth/create-account";
import {
  checkSetupKey,
  completeSetup,
  logSetupLink,
  setupKey,
} from "./auth/setup";
import { emailForIdentifier, login } from "./auth/sign-in";
import { mintRegistrationLink } from "./data/members/registration-links";
import {
  consumeRegistrationLink,
  getRegistrationLinkAssignments,
  getRegistrationLinkInfo,
} from "./data/members/registration-redeem";
import { ensureTeamRoles } from "./data/roles/builtin-roles";
import { updateRole } from "./data/roles/role-editing";
import { changePassword } from "./data/account";
import {
  seedIdentity,
  seedRegistrationLink,
  TRUNCATE_IDENTITY,
  TEAM_A,
  TEAM_B,
  USER_1,
} from "./data/identity-test-helpers";
import { capabilitiesForRole } from "./membership-shared";
import { monogramColor } from "./avatar-colors";
import { faceParts } from "./apps/avatar-shared";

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
});

const ACCOUNT = {
  username: "newowner",
  name: "New Owner",
  email: "new@owner.io",
  password: "Passw0rd!1",
  teamName: "New Team",
};

test("createAccountWithTeam writes user + team + owner membership with caps", async () => {
  const { user, team } = await createAccountWithTeam(ACCOUNT);
  assert.equal(user.username, "newowner");
  assert.equal(team.name, "New Team");

  const urow = (
    await db.select().from(usersTable).where(eq(usersTable.id, user.id))
  )[0]!;
  assert.equal(urow.email, "new@owner.io");
  assert.equal(urow.role, "owner");
  const arow = (
    await db.select().from(accountTable).where(eq(accountTable.userId, user.id))
  )[0]!;
  assert.equal(arow.providerId, "credential");
  assert.notEqual(arow.password, "Passw0rd!1");
  assert.ok(await verifyPassword("Passw0rd!1", arow.password!));

  const mrows = await db
    .select()
    .from(membershipsTable)
    .where(eq(membershipsTable.teamId, team.id));
  assert.equal(mrows.length, 1);
  assert.equal(mrows[0]!.userId, user.id);
  assert.equal(mrows[0]!.role, "owner");

  const caps = await db
    .select({ c: membershipCapabilitiesTable.capability })
    .from(membershipCapabilitiesTable)
    .where(eq(membershipCapabilitiesTable.membershipId, mrows[0]!.id));
  assert.deepEqual(
    new Set(caps.map((r) => r.c)),
    new Set(capabilitiesForRole("owner")),
  );
});

test("an account created with no picture gets a face, not the letters", async () => {
  const { user } = await createAccountWithTeam(ACCOUNT);
  const urow = (
    await db.select().from(usersTable).where(eq(usersTable.id, user.id))
  )[0]!;
  const parts = faceParts(urow.image);
  assert.ok(parts, `expected a generated face, got ${urow.image}`);
  assert.notEqual(parts.style, "initials");
});

test("createAccountWithTeam rejects a duplicate username / email / team name", async () => {
  await createAccountWithTeam(ACCOUNT);
  await assert.rejects(
    () =>
      createAccountWithTeam({
        ...ACCOUNT,
        email: "other@x.io",
        teamName: "Other",
      }),
    /username is taken/,
  );
  await assert.rejects(
    () =>
      createAccountWithTeam({
        ...ACCOUNT,
        username: "different",
        teamName: "Other",
      }),
    /email already exists/,
  );
  await assert.rejects(
    () =>
      createAccountWithTeam({
        ...ACCOUNT,
        username: "different",
        email: "other@x.io",
      }),
    /team name is taken/,
  );
});

test("createAccountWithTeams joins existing teams with per-team roles + caps, owning none", async () => {
  await seedIdentity(db);
  const { user, activeTeamId } = await createAccountWithTeams(
    {
      username: "joiner",
      name: "Joiner",
      email: "joiner@x.io",
      password: "Passw0rd!1",
    },
    [
      {
        teamId: TEAM_A,
        role: "member",
        capabilities: capabilitiesForRole("member"),
      },
      { teamId: TEAM_B, role: "viewer", capabilities: ["view"] },
    ],
  );
  assert.equal(activeTeamId, TEAM_A);
  const urow = (
    await db.select().from(usersTable).where(eq(usersTable.id, user.id))
  )[0]!;
  assert.equal(urow.role, "member");

  const mems = await db
    .select()
    .from(membershipsTable)
    .where(eq(membershipsTable.userId, user.id));
  assert.equal(mems.length, 2);
  const roleByTeam = Object.fromEntries(mems.map((m) => [m.teamId, m.role]));
  assert.equal(roleByTeam[TEAM_A], "member");
  assert.equal(roleByTeam[TEAM_B], "viewer");

  const memB = mems.find((m) => m.teamId === TEAM_B)!;
  const capsB = await db
    .select({ c: membershipCapabilitiesTable.capability })
    .from(membershipCapabilitiesTable)
    .where(eq(membershipCapabilitiesTable.membershipId, memB.id));
  assert.deepEqual(new Set(capsB.map((r) => r.c)), new Set(["view"]));
});

const AVATAR = "data:image/png;base64,iVBORw0KGgo=";

test("createAccountWithTeams stores the profile picture and refuses a bad one", async () => {
  await seedIdentity(db);
  const joining = {
    username: "joiner",
    name: "Joiner",
    email: "joiner@x.io",
    password: "Passw0rd!1",
  };
  const assignments = [
    {
      teamId: TEAM_A,
      role: "member" as const,
      capabilities: ["view" as const],
    },
  ];
  await assert.rejects(
    createAccountWithTeams(
      { ...joining, image: "https://example.com/a.png" },
      assignments,
    ),
    /Unsupported profile picture/,
  );
  const { user } = await createAccountWithTeams(
    { ...joining, image: AVATAR },
    assignments,
  );
  const urow = (
    await db.select().from(usersTable).where(eq(usersTable.id, user.id))
  )[0]!;
  assert.equal(urow.image, AVATAR);
  assert.equal((await db.select().from(teamsTable)).length, 2);
});

test("createAccountWithTeams skips teams deleted before use, and fails if none remain", async () => {
  await seedIdentity(db);
  const { user } = await createAccountWithTeams(
    {
      username: "partial",
      name: "Partial",
      email: "p@x.io",
      password: "Passw0rd!1",
    },
    [
      {
        teamId: TEAM_A,
        role: "member",
        capabilities: capabilitiesForRole("member"),
      },
      { teamId: "team_gone", role: "member", capabilities: [] },
    ],
  );
  const mems = await db
    .select()
    .from(membershipsTable)
    .where(eq(membershipsTable.userId, user.id));
  assert.equal(mems.length, 1);
  assert.equal(mems[0]!.teamId, TEAM_A);

  await assert.rejects(
    () =>
      createAccountWithTeams(
        {
          username: "ghost",
          name: "Ghost",
          email: "g@x.io",
          password: "Passw0rd!1",
        },
        [{ teamId: "team_gone", role: "member", capabilities: [] }],
      ),
    /no longer exist/,
  );
  const ghost = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.username, "ghost"));
  assert.equal(ghost.length, 0);
});

test("a registration link opens no account in a team being closed", async () => {
  await seedIdentity(db);
  const { link } = await runWithIdentity(
    { userId: USER_1, teamId: TEAM_A },
    () =>
      mintRegistrationLink({
        mode: "existing_teams",
        teamAssignments: [{ teamId: TEAM_A, role: "member" }],
      }),
  );
  const token = link.split("/register/")[1]!;
  assert.equal((await getRegistrationLinkInfo(token)).valid, true);
  await db
    .update(teamsTable)
    .set({ terminateAfter: "2099-01-01T00:00:00.000Z" })
    .where(eq(teamsTable.id, TEAM_A));
  assert.equal((await getRegistrationLinkInfo(token)).valid, false);
  await assert.rejects(
    () =>
      createAccountWithTeams(
        {
          username: "late",
          name: "Late",
          email: "l@x.io",
          password: "Passw0rd!1",
        },
        [{ teamId: TEAM_A, role: "member", capabilities: [] }],
      ),
    /no longer exist/,
  );
});

const joinThrough = async (link: string, username: string) => {
  const token = link.split("/register/")[1]!;
  const { user } = await createAccountWithTeams(
    {
      username,
      name: username,
      email: `${username}@x.io`,
      password: "Passw0rd!1",
    },
    await getRegistrationLinkAssignments(token),
    { guard: (tx) => consumeRegistrationLink(tx, token, username) },
  );
  const [m] = await db
    .select()
    .from(membershipsTable)
    .where(eq(membershipsTable.userId, user.id));
  const caps = await db
    .select({ c: membershipCapabilitiesTable.capability })
    .from(membershipCapabilitiesTable)
    .where(eq(membershipCapabilitiesTable.membershipId, m!.id));
  return { roleId: m!.roleId, caps: caps.map((r) => r.c).sort() };
};

test("a registration link gives the role as the team has it when they register", async () => {
  await seedIdentity(db);
  const { link, roleId } = await runWithIdentity(
    { userId: USER_1, teamId: TEAM_A },
    async () => {
      const { link } = await mintRegistrationLink({
        mode: "existing_teams",
        teamAssignments: [{ teamId: TEAM_A, role: "member" }],
      });
      const roleId = (await ensureTeamRoles(getDb(), TEAM_A)).get("member")!;
      await updateRole({
        id: roleId,
        name: "Member",
        capabilities: ["view", "view_logs"],
      });
      return { link, roleId };
    },
  );
  assert.deepEqual(await joinThrough(link, "newcomer"), {
    roleId,
    caps: ["view", "view_logs"],
  });
});

test("a registration link with hand-picked permissions keeps them", async () => {
  await seedIdentity(db);
  const { link } = await runWithIdentity(
    { userId: USER_1, teamId: TEAM_A },
    () =>
      mintRegistrationLink({
        mode: "existing_teams",
        teamAssignments: [
          { teamId: TEAM_A, role: "member", capabilities: ["view_logs"] },
        ],
      }),
  );
  assert.deepEqual(await joinThrough(link, "picked"), {
    roleId: null,
    caps: ["view", "view_logs"],
  });
});

test("createAccountWithTeams consumes the registration link (single-use); a spent link rolls back", async () => {
  await seedIdentity(db);
  const rawToken = await seedRegistrationLink(db);
  const join = (username: string) =>
    createAccountWithTeams(
      {
        username,
        name: username,
        email: `${username}@reg.io`,
        password: "Passw0rd!1",
      },
      [
        {
          teamId: TEAM_A,
          role: "member",
          capabilities: capabilitiesForRole("member"),
        },
      ],
      { guard: (tx) => consumeRegistrationLink(tx, rawToken, username) },
    );
  await join("first");
  await assert.rejects(() => join("second"), /no longer valid/);
  const names = (await db.select().from(usersTable)).map((u) => u.username);
  assert.ok(names.includes("first"));
  assert.ok(!names.includes("second"));
});

test("registration link is single-use: two concurrent registrations, exactly one wins", async () => {
  const rawToken = await seedRegistrationLink(db);

  const register = (username: string) =>
    createAccountWithTeam(
      {
        username,
        name: username,
        email: `${username}@reg.io`,
        password: "Passw0rd!1",
        teamName: `${username}-team`,
      },
      { guard: (tx) => consumeRegistrationLink(tx, rawToken, username) },
    );

  const results = await Promise.allSettled([
    register("racer_a"),
    register("racer_b"),
  ]);
  const fulfilled = results.filter((r) => r.status === "fulfilled");
  const rejected = results.filter((r) => r.status === "rejected");
  assert.equal(fulfilled.length, 1, "exactly one registration succeeds");
  assert.equal(rejected.length, 1, "exactly one registration is rejected");
  assert.match(
    (rejected[0] as PromiseRejectedResult).reason.message,
    /no longer valid/,
  );

  const userCount = (await db.select().from(usersTable)).length;
  assert.equal(userCount, 1, "one account total from the single-use link");
  const link = (
    await db
      .select()
      .from(registrationLinksTable)
      .where(eq(registrationLinksTable.id, "reg_1"))
  )[0]!;
  assert.equal(link.status, "used");
  assert.ok(
    link.usedByUsername === "racer_a" || link.usedByUsername === "racer_b",
  );
});

test("registration link consume rejects an expired link", async () => {
  const rawToken = await seedRegistrationLink(db, {
    id: "reg_exp",
    expiresAt: "2000-01-01T00:00:00.000Z",
  });
  await assert.rejects(
    () =>
      createAccountWithTeam(
        {
          username: "late",
          name: "late",
          email: "late@reg.io",
          password: "Passw0rd!1",
          teamName: "late-team",
        },
        { guard: (tx) => consumeRegistrationLink(tx, rawToken, "late") },
      ),
    /no longer valid/,
  );
  assert.equal((await db.select().from(usersTable)).length, 0);
});

test("login reads the RELATIONAL password - a relational password change is seen immediately (stale-password regression)", async () => {
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner", password: "Oldpass!1" },
    ],
  });
  const email = `${USER_1}@example.io`;

  assert.equal(
    (await login(email, "wrongpass")).ok,
    false,
    "wrong password rejected",
  );
  await assertLoginAccepts(email, "Oldpass!1");

  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, async () => {
    await changePassword({
      currentPassword: "Oldpass!1",
      newPassword: "Newpass!2",
    });
  });

  assert.equal(
    (await login(email, "Oldpass!1")).ok,
    false,
    "old password no longer works after a relational change",
  );
  await assertLoginAccepts(email, "Newpass!2");
});

test("login refuses a suspended account", async () => {
  await seedIdentity(db, {
    users: [
      {
        id: USER_1,
        teamId: TEAM_A,
        role: "owner",
        password: "Passw0rd!1",
        suspended: true,
      },
    ],
  });
  const res = await login(`${USER_1}@example.io`, "Passw0rd!1");
  assert.equal(res.ok, false);
  assert.match(res.error?.message ?? "", /suspended/);
});

test("a WRONG password on a suspended account is the GENERIC error, not an enumeration oracle", async () => {
  await seedIdentity(db, {
    users: [
      {
        id: USER_1,
        teamId: TEAM_A,
        role: "owner",
        password: "Passw0rd!1",
        suspended: true,
      },
    ],
  });
  const res = await login(`${USER_1}@example.io`, "not-the-password");
  assert.equal(res.ok, false);
  assert.match(res.error?.message ?? "", /Invalid email or password/);
  assert.doesNotMatch(res.error?.message ?? "", /suspended/i);
});

async function assertLoginAccepts(
  email: string,
  password: string,
): Promise<void> {
  try {
    const res = await login(email, password);
    assert.notEqual(res.ok, false, `login should accept ${password}`);
  } catch (e) {
    assert.match(
      (e as Error).message,
      /request scope/,
      "login reached the cookie write (credentials accepted)",
    );
  }
}

const setupOwner = (username: string) =>
  createAccountWithTeam(
    {
      username,
      name: username,
      email: `${username}@setup.io`,
      password: "Passw0rd!1",
      teamName: `${username}-team`,
    },
    { isInstanceAdmin: true, isInstanceOwner: true },
  );

test("first-run setup: two concurrent owner claims, exactly one wins", async () => {
  const results = await Promise.allSettled([
    setupOwner("owner_a"),
    setupOwner("owner_b"),
  ]);
  assert.equal(
    results.filter((r) => r.status === "fulfilled").length,
    1,
    "exactly one setup succeeds",
  );
  const rejected = results.filter((r) => r.status === "rejected");
  assert.equal(rejected.length, 1, "exactly one setup is rejected");
  assert.match(
    (rejected[0] as PromiseRejectedResult).reason.message,
    /already been completed/,
  );

  assert.equal((await db.select().from(usersTable)).length, 1);
  const settings = await db.select().from(instanceSettingsTable);
  assert.equal(settings.length, 1);
  const winner = (await db.select().from(usersTable))[0]!;
  assert.equal(settings[0]!.ownerUserId, winner.id);
});

test("first-run setup: a second owner claim after one succeeds is refused", async () => {
  await setupOwner("owner_first");
  await assert.rejects(
    () => setupOwner("owner_second"),
    /already been completed/,
  );
  assert.equal((await db.select().from(usersTable)).length, 1);
});

const PICTURE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==";

const WIZARD = {
  teamName: "Acme",
  name: "Ada Lovelace",
  email: "ada@acme.io",
  password: "Passw0rd!1",
};

const FIRST_RUN = { isInstanceAdmin: true, isInstanceOwner: true };

test("first-run setup: the handle is derived from the name", async () => {
  const { user } = await createAccountWithTeam(WIZARD, FIRST_RUN);
  assert.equal(user.username, "ada-lovelace");
});

test("first-run setup: a hand-edited handle wins over the derived one", async () => {
  const { user } = await createAccountWithTeam(
    { ...WIZARD, username: "ada" },
    FIRST_RUN,
  );
  assert.equal(user.username, "ada");
});

test("first-run setup: the monogram colour follows the name", async () => {
  const { user } = await createAccountWithTeam(WIZARD, FIRST_RUN);
  assert.equal(user.avatarColor, monogramColor(WIZARD.name));
  assert.notEqual(monogramColor("Ada Lovelace"), monogramColor("Grace Hopper"));
});

test("first-run setup: both pictures are stored", async () => {
  await createAccountWithTeam(
    { ...WIZARD, image: PICTURE, teamImage: PICTURE },
    FIRST_RUN,
  );
  const [row] = await db.select().from(usersTable);
  assert.equal(row!.image, PICTURE);
  const [team] = await db.select().from(teamsTable);
  assert.equal(team!.image, PICTURE);
});

test("first-run setup: a picture that is not an image data-URI is refused", async () => {
  const res = await completeSetup({
    ...WIZARD,
    image: "https://elsewhere.example/ada.png",
    key: setupKey(),
  });
  assert.equal(res.ok, false);
  assert.match(res.error?.message ?? "", /profile picture/);
  assert.equal((await db.select().from(usersTable)).length, 0);
});

async function withSetupKey(key: string | null, fn: () => Promise<void>) {
  const before = process.env.DEPLO_SETUP_KEY;
  if (key === null) delete process.env.DEPLO_SETUP_KEY;
  else process.env.DEPLO_SETUP_KEY = key;
  try {
    await fn();
  } finally {
    if (before === undefined) delete process.env.DEPLO_SETUP_KEY;
    else process.env.DEPLO_SETUP_KEY = before;
  }
}

const SETUP_KEY = "a3f9c1d84b7e2065";

async function setupRefusal(
  input: Parameters<typeof completeSetup>[0],
): Promise<string | null> {
  try {
    const res = await completeSetup(input);
    return res.ok ? null : (res.error?.message ?? "refused");
  } catch (e) {
    assert.match(String(e), /cookies/);
    return null;
  }
}

for (const unset of [null, ""])
  test(`setup key: ${unset === null ? "none" : "an empty one"} still gates setup, with a derived key`, async () => {
    await withSetupKey(unset, async () => {
      assert.equal(checkSetupKey(null), "missing");
      assert.equal(checkSetupKey("anything"), "wrong");
      assert.match((await setupRefusal(WIZARD)) ?? "", /setup link/);
      assert.equal((await db.select().from(usersTable)).length, 0);
      assert.match(setupKey(), /^[0-9a-f]{32}$/);
      assert.equal(await setupRefusal({ ...WIZARD, key: setupKey() }), null);
      assert.equal((await db.select().from(usersTable)).length, 1);
    });
  });

test("setup key: the derived one is printed at boot, a configured one is not", async () => {
  const lines: string[] = [];
  const log = console.log;
  console.log = (line: string) => void lines.push(line);
  try {
    await withSetupKey(null, logSetupLink);
    await withSetupKey(SETUP_KEY, logSetupLink);
  } finally {
    console.log = log;
  }
  assert.equal(lines.length, 1);
  assert.ok(lines[0]!.endsWith(`/setup?key=${setupKey()}`));
});

test("setup key: the installer's link creates the first account", async () => {
  await withSetupKey(SETUP_KEY, async () => {
    assert.equal(checkSetupKey(SETUP_KEY), "ok");
    assert.equal(await setupRefusal({ ...WIZARD, key: SETUP_KEY }), null);
    assert.equal((await db.select().from(usersTable)).length, 1);
  });
});

test("setup key: a wrong key claims nothing", async () => {
  await withSetupKey(SETUP_KEY, async () => {
    assert.equal(checkSetupKey("b3f9c1d84b7e2065"), "wrong");
    for (const key of ["b3f9c1d84b7e2065", "short", `${SETUP_KEY}x`, ""]) {
      assert.match(
        (await setupRefusal({ ...WIZARD, key })) ?? "",
        /setup link/,
      );
    }
    assert.equal((await db.select().from(usersTable)).length, 0);
  });
});

test("setup key: no key at all claims nothing", async () => {
  await withSetupKey(SETUP_KEY, async () => {
    assert.equal(checkSetupKey(null), "missing");
    assert.equal(checkSetupKey(undefined), "missing");
    assert.match((await setupRefusal(WIZARD)) ?? "", /setup link/);
    assert.equal((await db.select().from(usersTable)).length, 0);
  });
});

test("a username resolves to its address, and an unknown one is left alone", async () => {
  await seedIdentity(db);
  const row = (
    await db.select().from(usersTable).where(eq(usersTable.id, USER_1))
  )[0]!;
  assert.equal(
    await emailForIdentifier(row.username.toUpperCase()),
    row.email.toLowerCase(),
  );
  assert.equal(await emailForIdentifier(row.email), row.email.toLowerCase());
  assert.equal(await emailForIdentifier("nobody-here"), "nobody-here");
});
