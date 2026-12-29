import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import {
  memberships as membershipsTable,
  membershipCapabilities as membershipCapabilitiesTable,
} from "../../db/schema/control-plane/access-control";
import { activities as activitiesTable } from "../../db/schema/control-plane/activity";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import {
  teams as teamsTable,
  users as usersTable,
} from "../../db/schema/control-plane/identity";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import { folders as foldersTable } from "../../db/schema/control-plane/projects";
import { runWithIdentity } from "../../auth/request-context";
import { encryptSecret } from "../../crypto";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import { capabilitiesForRole } from "../../membership-shared";
import {
  seedIdentity,
  TRUNCATE_IDENTITY,
  TEAM_A,
  TEAM_B,
  USER_1,
} from "../identity-test-helpers";
import {
  seedApp,
  seedServer,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";
import { deleteUser } from "./delete";
import { getDeleteUserImpact } from "./delete-impact";

const USER_2 = "user_2";
const USER_3 = "user_3";
const T0 = "2026-01-01T00:00:00.000Z";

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
  await pg.exec(TRUNCATE_PROJECT_GRAPH);
  await pg.exec(TRUNCATE_IDENTITY);
});

async function addMembership(userId: string, teamId: string, role = "member") {
  const membershipId = `mem_${userId}_${teamId}`;
  await db.insert(membershipsTable).values({
    id: membershipId,
    userId,
    teamId,
    role,
    createdAt: T0,
  });
  await db.insert(membershipCapabilitiesTable).values(
    capabilitiesForRole(role as "owner" | "member" | "viewer").map((c) => ({
      membershipId,
      capability: c,
    })),
  );
}

async function seedFolder(id: string, teamId: string, ownerUserId: string) {
  await db.insert(foldersTable).values({
    id,
    teamId,
    name: id,
    ownerUserId,
    createdAt: T0,
    updatedAt: T0,
  });
}

async function exists(
  table: typeof teamsTable | typeof usersTable | typeof appsTable,
  id: string,
): Promise<boolean> {
  const rows = await db
    .select({ id: table.id })
    .from(table)
    .where(eq(table.id, id));
  return rows.length > 0;
}

async function seedAdminAndTarget() {
  await seedIdentity(db, {
    teams: [
      { id: TEAM_A, slug: "alpha" },
      { id: TEAM_B, slug: "beta", founderUserId: USER_2 },
    ],
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: USER_2, teamId: TEAM_B, role: "owner", isInstanceAdmin: false },
    ],
  });
}

const ALL_OFF = {
  deleteCreatedApps: false,
  deleteOwnedWorkspaces: false,
  deleteFoundedTeams: false,
};

test("a team the user is alone in is deleted with the account, apps and all", async () => {
  await seedAdminAndTarget();
  await seedServer(db);
  await seedApp(db, {
    id: "prj_solo",
    teamId: TEAM_B,
    createdByUserId: USER_2,
  });

  const impact = await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    getDeleteUserImpact(USER_2),
  );
  assert.equal(impact.soloTeams.length, 1);
  assert.equal(impact.soloTeams[0]!.appCount, 1);
  assert.equal(impact.soloTeams[0]!.otherMemberCount, 0);
  assert.equal(impact.createdAppCount, 0);

  const res = await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    deleteUser(USER_2, ALL_OFF),
  );

  assert.equal(res.teamsDeleted, 1);
  assert.equal(res.appsDeleted, 1);
  assert.equal(await exists(usersTable, USER_2), false);
  assert.equal(await exists(teamsTable, TEAM_B), false);
  assert.equal(await exists(appsTable, "prj_solo"), false);
});

test("the account's last team takes its backups with it, and one it can't reach is announced (REL-01)", async () => {
  await seedAdminAndTarget();
  await seedServer(db, "srv_host", { deploHost: true });
  const key = encryptSecret("k");
  await pg.query(
    `insert into backup_destination (id, team_id, name, kind, provider, endpoint, region, bucket, access_key_enc, secret_key_enc, status, created_at)
       values ('s3_ok', $1, 'Nightly bucket', 's3', 'aws', 'https://s3.acme.com', 'r', 'b', $2, $2, 'connected', $3),
              ('s3_bad', $1, 'Old bucket', 's3', 'aws', 'https://s3.acme.com', 'r', 'b', 'garbage', 'garbage', 'connected', $3),
              ('s3_down', $1, 'Down bucket', 's3', 'aws', 'https://s3.acme.com', 'r', 'down', $2, $2, 'connected', $3)`,
    [TEAM_B, key, T0],
  );
  const deleted: { via: string; key: string; prefix: boolean }[] = [];
  __setAgentConnectorForTest(
    async (serverId) =>
      ({
        hello: async () => ({ capabilities: ["backup"] }),
        s3Delete: async (
          t: { bucket: string; objectKey: string },
          prefix: boolean,
        ) => {
          if (t.bucket === "down")
            return { ok: false, error: "503 Slow Down", deleted: 0 };
          deleted.push({ via: serverId, key: t.objectKey, prefix });
          return { ok: true, error: "", deleted: 1 };
        },
        close() {},
      }) as unknown as AgentConnection,
  );
  const warnings: string[] = [];
  const warn = console.warn;
  console.warn = (m: unknown) => void warnings.push(String(m));
  try {
    await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
      deleteUser(USER_2, ALL_OFF),
    );
    for (let i = 0; i < 100 && warnings.length < 2; i++)
      await new Promise((r) => setTimeout(r, 20));
  } finally {
    console.warn = warn;
    __setAgentConnectorForTest();
  }
  assert.deepEqual(deleted, [
    { via: "srv_host", key: `deplo/${TEAM_B}/`, prefix: true },
  ]);
  const queued = async () =>
    (await pg.query(`select id from pending_backup_sweeps`)).rows.length;
  for (let i = 0; i < 100 && (await queued()) > 1; i++)
    await new Promise((r) => setTimeout(r, 20));
  assert.equal(await queued(), 1, "the bucket that refused is tried again");
  for (const left of [
    /Old bucket.*deplo\/team_b\//,
    /Down bucket: 503 Slow Down/,
  ])
    assert.ok(
      warnings.some((w) => left.test(w)),
      warnings.join("\n"),
    );
});

test("a shared team survives; the account just loses its membership", async () => {
  await seedAdminAndTarget();
  await addMembership(USER_1, TEAM_B, "member");

  const impact = await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    getDeleteUserImpact(USER_2),
  );
  assert.equal(impact.soloTeams.length, 0);
  assert.deepEqual(
    impact.foundedTeams.map((t) => t.teamId),
    [TEAM_B],
  );
  assert.equal(impact.foundedTeams[0]!.otherMemberCount, 1);

  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    deleteUser(USER_2, ALL_OFF),
  );

  assert.equal(await exists(teamsTable, TEAM_B), true);
  const left = await db
    .select()
    .from(membershipsTable)
    .where(eq(membershipsTable.teamId, TEAM_B));
  assert.equal(left.length, 1);
  const team = (
    await db
      .select({ founderUserId: teamsTable.founderUserId })
      .from(teamsTable)
      .where(eq(teamsTable.id, TEAM_B))
  )[0]!;
  assert.equal(team.founderUserId, USER_1, "the team passes to who is left");
});

test("a team they founded passes to the longest-standing owner who can run it", async () => {
  await seedIdentity(db, {
    teams: [
      { id: TEAM_A, slug: "alpha" },
      { id: TEAM_B, slug: "beta", founderUserId: USER_2 },
    ],
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: USER_2, teamId: TEAM_B, role: "owner", isInstanceAdmin: false },
      { id: "u_off", teamId: TEAM_B, role: "owner", suspended: true },
      { id: "u_part", teamId: TEAM_B, role: "member" },
      { id: "u_old", teamId: TEAM_B, role: "member" },
      { id: "u_heir", teamId: TEAM_B, role: "owner", isInstanceAdmin: false },
    ],
  });
  await pg.exec(`
    update memberships set granular = true where user_id = 'u_part';
    update memberships set created_at = '2026-03-01' where user_id = 'u_heir';`);
  await seedFolder("fld_founded", TEAM_B, USER_2);
  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    deleteUser(USER_2, ALL_OFF),
  );
  const founder = async () =>
    (
      await db
        .select({ id: teamsTable.founderUserId })
        .from(teamsTable)
        .where(eq(teamsTable.id, TEAM_B))
    )[0]!.id;
  assert.equal(await founder(), "u_heir");
  const [folder] = await db
    .select({ ownerUserId: foldersTable.ownerUserId })
    .from(foldersTable);
  assert.equal(folder!.ownerUserId, "u_heir");

  // No other active owner: the longest-standing member who reaches the whole team.
  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    deleteUser("u_heir", ALL_OFF),
  );
  assert.equal(await founder(), "u_old");
  const caps = await db
    .select({ c: membershipCapabilitiesTable.capability })
    .from(membershipCapabilitiesTable)
    .where(eq(membershipCapabilitiesTable.membershipId, "mem_u_old"));
  assert.equal(caps.length, capabilitiesForRole("owner").length);

  // Only a suspended and a limited person left: nobody is raised.
  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    deleteUser("u_old", ALL_OFF),
  );
  assert.equal(await founder(), null);
  const raised = await db
    .select({ c: membershipCapabilitiesTable.capability })
    .from(membershipCapabilitiesTable)
    .where(eq(membershipCapabilitiesTable.membershipId, "mem_u_part"));
  assert.ok(!raised.some((r) => r.c === "manage_team"));
});

test("deleteFoundedTeams takes the shared team too", async () => {
  await seedAdminAndTarget();
  await addMembership(USER_1, TEAM_B, "member");

  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    deleteUser(USER_2, { ...ALL_OFF, deleteFoundedTeams: true }),
  );

  assert.equal(await exists(teamsTable, TEAM_B), false);
});

test("apps they created in a surviving team are kept unless asked for", async () => {
  await seedAdminAndTarget();
  await addMembership(USER_2, TEAM_A, "member");
  await seedServer(db);
  await seedApp(db, {
    id: "prj_theirs",
    teamId: TEAM_A,
    createdByUserId: USER_2,
  });
  await seedApp(db, {
    id: "prj_mine",
    teamId: TEAM_A,
    createdByUserId: USER_1,
  });
  await db.delete(teamsTable).where(eq(teamsTable.id, TEAM_B));

  const impact = await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    getDeleteUserImpact(USER_2),
  );
  assert.equal(impact.createdAppCount, 1);

  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    deleteUser(USER_2, ALL_OFF),
  );
  assert.equal(await exists(appsTable, "prj_theirs"), true);
  const row = (
    await db
      .select({ createdByUserId: appsTable.createdByUserId })
      .from(appsTable)
      .where(eq(appsTable.id, "prj_theirs"))
  )[0]!;
  assert.equal(row.createdByUserId, null);
});

test("deleteCreatedApps removes their apps and only theirs", async () => {
  await seedAdminAndTarget();
  await addMembership(USER_2, TEAM_A, "member");
  await seedServer(db);
  await seedApp(db, {
    id: "prj_theirs",
    teamId: TEAM_A,
    createdByUserId: USER_2,
  });
  await seedApp(db, {
    id: "prj_mine",
    teamId: TEAM_A,
    createdByUserId: USER_1,
  });
  await db.delete(teamsTable).where(eq(teamsTable.id, TEAM_B));

  const res = await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    deleteUser(USER_2, { ...ALL_OFF, deleteCreatedApps: true }),
  );

  assert.equal(res.appsDeleted, 1);
  assert.equal(await exists(appsTable, "prj_theirs"), false);
  assert.equal(await exists(appsTable, "prj_mine"), true);
});

test("deleteOwnedWorkspaces takes the folder and the apps inside it", async () => {
  await seedAdminAndTarget();
  await addMembership(USER_2, TEAM_A, "member");
  await seedServer(db);
  await seedFolder("fld_theirs", TEAM_A, USER_2);
  await seedApp(db, {
    id: "prj_in_folder",
    teamId: TEAM_A,
    folderId: "fld_theirs",
    createdByUserId: USER_1,
  });
  await db.delete(teamsTable).where(eq(teamsTable.id, TEAM_B));

  const impact = await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    getDeleteUserImpact(USER_2),
  );
  assert.equal(impact.ownedFolderCount, 1);
  assert.equal(impact.ownedAppCount, 1);

  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    deleteUser(USER_2, { ...ALL_OFF, deleteOwnedWorkspaces: true }),
  );
  assert.equal(await exists(appsTable, "prj_in_folder"), false);
  const folders = await db
    .select()
    .from(foldersTable)
    .where(eq(foldersTable.id, "fld_theirs"));
  assert.equal(folders.length, 0);
});

test("an unclaimed folder is kept, and passes to the team's primary owner", async () => {
  await seedAdminAndTarget();
  await addMembership(USER_2, TEAM_A, "member");
  await seedFolder("fld_theirs", TEAM_A, USER_2);
  await db.delete(teamsTable).where(eq(teamsTable.id, TEAM_B));

  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    deleteUser(USER_2, ALL_OFF),
  );

  const folder = (
    await db
      .select({ ownerUserId: foldersTable.ownerUserId })
      .from(foldersTable)
      .where(eq(foldersTable.id, "fld_theirs"))
  )[0]!;
  assert.equal(folder.ownerUserId, USER_1, "TEAM_A's founder takes it");
});

test("a folder in a team they founded goes to who takes the team", async () => {
  await seedAdminAndTarget();
  await addMembership(USER_1, TEAM_B, "member");
  await seedFolder("fld_founded", TEAM_B, USER_2);

  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    deleteUser(USER_2, ALL_OFF),
  );

  assert.equal(await exists(teamsTable, TEAM_B), true);
  const folder = (
    await db
      .select({ ownerUserId: foldersTable.ownerUserId })
      .from(foldersTable)
      .where(eq(foldersTable.id, "fld_founded"))
  )[0]!;
  assert.equal(folder.ownerUserId, USER_1, "the only member left");
});

test("an admin can't delete their own account", async () => {
  await seedAdminAndTarget();

  await assert.rejects(
    runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
      deleteUser(USER_1, ALL_OFF),
    ),
    /can't delete your own account/,
  );
  assert.equal(await exists(usersTable, USER_1), true);
});

test("the instance owner's account is off limits", async () => {
  await seedIdentity(db, {
    teams: [
      { id: TEAM_A, slug: "alpha" },
      { id: TEAM_B, slug: "beta", founderUserId: USER_2 },
    ],
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: USER_2, teamId: TEAM_B, role: "owner" },
    ],
  });
  await db
    .insert(instanceSettings)
    .values({ id: "default", ownerUserId: USER_2, updatedAt: T0 });

  const impact = await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    getDeleteUserImpact(USER_2),
  );
  assert.match(impact.blockedReason ?? "", /Transfer ownership first/);

  await assert.rejects(
    runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
      deleteUser(USER_2, ALL_OFF),
    ),
    /Transfer ownership first/,
  );
  assert.equal(await exists(usersTable, USER_2), true);
});

test("deleting a fellow admin is fine - the caller is the surviving admin", async () => {
  await seedIdentity(db, {
    teams: [
      { id: TEAM_A, slug: "alpha" },
      { id: TEAM_B, slug: "beta", founderUserId: USER_2 },
    ],
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: USER_2, teamId: TEAM_B, role: "owner" },
    ],
  });

  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    deleteUser(USER_2, ALL_OFF),
  );

  const admins = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(eq(usersTable.isInstanceAdmin, true));
  assert.deepEqual(
    admins.map((a) => a.id),
    [USER_1],
  );
});

test("a non-admin can't delete anyone", async () => {
  await seedIdentity(db, {
    teams: [{ id: TEAM_A, slug: "alpha" }],
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: USER_2, teamId: TEAM_A, role: "member", isInstanceAdmin: false },
      { id: USER_3, teamId: TEAM_A, role: "member", isInstanceAdmin: false },
    ],
  });

  await assert.rejects(
    runWithIdentity({ userId: USER_2, teamId: TEAM_A }, () =>
      deleteUser(USER_3, ALL_OFF),
    ),
    /Only an instance admin/,
  );
  await assert.rejects(
    runWithIdentity({ userId: USER_2, teamId: TEAM_A }, () =>
      getDeleteUserImpact(USER_3),
    ),
    /Only an instance admin/,
  );
});

test("a team left with no member manager is healed, and says so first", async () => {
  await seedIdentity(db, {
    teams: [
      { id: TEAM_A, slug: "alpha" },
      { id: TEAM_B, slug: "beta", founderUserId: USER_2 },
    ],
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: USER_2, teamId: TEAM_B, role: "owner", isInstanceAdmin: false },
      { id: USER_3, teamId: TEAM_B, role: "viewer", isInstanceAdmin: false },
    ],
  });

  const impact = await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    getDeleteUserImpact(USER_2),
  );
  assert.deepEqual(impact.vacatedTeams, ["beta"]);

  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    deleteUser(USER_2, ALL_OFF),
  );

  const caps = await db
    .select({ capability: membershipCapabilitiesTable.capability })
    .from(membershipCapabilitiesTable)
    .innerJoin(
      membershipsTable,
      eq(membershipsTable.id, membershipCapabilitiesTable.membershipId),
    )
    .where(eq(membershipsTable.teamId, TEAM_B));
  const held = caps.map((c) => c.capability);
  assert.ok(held.includes("manage_members"), "the survivor can manage members");
  assert.ok(held.includes("manage_team"), "the survivor can manage the team");
  assert.ok(
    held.includes("manage_roles"),
    "and the roles - every write to a member re-asserts all three",
  );
});

test("the Activity it leaves lands only in the teams it concerns, naming no other", async () => {
  await seedIdentity(db, {
    teams: [
      { id: TEAM_A, slug: "alpha" },
      { id: TEAM_B, slug: "secret-beta" },
    ],
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: USER_2, teamId: TEAM_B, role: "owner", isInstanceAdmin: false },
      { id: USER_3, teamId: TEAM_B, role: "viewer", isInstanceAdmin: false },
    ],
  });
  await db
    .update(teamsTable)
    .set({ createdAt: "2026-02-01T00:00:00.000Z" })
    .where(eq(teamsTable.id, TEAM_B));
  await seedFolder("fld_x", TEAM_B, USER_2);

  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    deleteUser(USER_2, ALL_OFF),
  );

  const rows = await db
    .select({
      teamId: activitiesTable.teamId,
      message: activitiesTable.message,
    })
    .from(activitiesTable);
  assert.deepEqual(
    rows.filter((r) => r.teamId === TEAM_A),
    [],
    "the oldest team hears nothing about a team it is not in",
  );
  assert.deepEqual(rows.map((r) => r.message).sort(), [
    "1 folder @user_2 owned now belongs to the primary owner",
    "Deleted the account @user_2",
    "Transferred ownership of this team to @user_3",
  ]);
  assert.ok(rows.every((r) => r.teamId === TEAM_B));
});
