import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { folderGrants } from "../../db/schema/control-plane/access-control";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import {
  environments as environmentsTable,
  folders as foldersTable,
  projects as projectsTable,
} from "../../db/schema/control-plane/projects";
import { runWithIdentity } from "../../auth/request-context";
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
import { moveAppToFolder, moveAppsToFolder } from "../folders";
import { moveAppToProject, moveAppToEnvironment } from "../projects/placement";
import { transferAppToTeam, appTransferInfo } from "./team-transfer";
import { seedDatabase } from "../backup-test-helpers";
import { insertEnvVars } from "../app-graph-load";
import { activities } from "../../db/schema/control-plane/activity";
import { encryptSecret } from "../../crypto";
import { ALL_CAPABILITIES, type Capability } from "../../types/identity";

let db: TestDb;
let pg: PGlite;

const MOVER = "user_mover";
const APP = "prj_movable";
const APP_2 = "prj_movable_2";
const MY_FOLDER = "fld_mine";
const THEIR_FOLDER = "fld_theirs";
const PROJECT = "prc_target";
const ENV_MAIN = "environ_main";
const ENV_SIDE = "environ_side";
const T0 = "2026-01-01T00:00:00.000Z";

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
  await pg.exec(
    `truncate table projects, environments, activities restart identity cascade;`,
  );
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      {
        id: MOVER,
        teamId: TEAM_A,
        role: "member",
        capabilities: ["view", "move_apps"],
      },
      { id: `${MOVER}_b`, teamId: TEAM_B, role: "owner" },
    ],
  });
  await pg.exec(
    `insert into memberships (id, user_id, team_id, role, created_at)
       values ('mem_mover_b', '${MOVER}', '${TEAM_B}', 'member', '${T0}');
     insert into membership_capabilities (membership_id, capability)
       values ('mem_mover_b', 'view'), ('mem_mover_b', 'move_apps');`,
  );
  await seedServer(db);
  await db.insert(foldersTable).values([
    {
      id: MY_FOLDER,
      teamId: TEAM_A,
      name: "Mine",
      ownerUserId: MOVER,
      createdAt: T0,
      updatedAt: T0,
    },
    {
      id: THEIR_FOLDER,
      teamId: TEAM_A,
      name: "Theirs",
      ownerUserId: USER_1,
      createdAt: T0,
      updatedAt: T0,
    },
  ]);
  await db.insert(projectsTable).values({
    id: PROJECT,
    teamId: TEAM_A,
    name: "Target",
    slug: "target",
    createdAt: T0,
    updatedAt: T0,
  });
  await db.insert(environmentsTable).values([
    {
      id: ENV_MAIN,
      projectId: PROJECT,
      name: "production",
      slug: "production",
      kind: "production",
      isDefault: true,
      position: 0,
      createdAt: T0,
      updatedAt: T0,
    },
    {
      id: ENV_SIDE,
      projectId: PROJECT,
      name: "staging",
      slug: "staging",
      kind: "preview",
      isDefault: false,
      position: 1,
      createdAt: T0,
      updatedAt: T0,
    },
  ]);
  await seedApp(db, { id: APP, teamId: TEAM_A, slug: "movable" });
  await seedApp(db, { id: APP_2, teamId: TEAM_A, slug: "movable-2" });
});

const asMover = <T>(fn: () => Promise<T>, teamId = TEAM_A): Promise<T> =>
  runWithIdentity({ userId: MOVER, teamId }, fn);

async function setCaps(caps: Capability[]): Promise<void> {
  await pg.exec(
    `delete from membership_capabilities where membership_id = 'mem_${MOVER}';`,
  );
  const wanted = new Set<Capability>([...caps, "view"]);
  const values = ALL_CAPABILITIES.filter((c) => wanted.has(c))
    .map((c) => `('mem_${MOVER}', '${c}')`)
    .join(", ");
  await pg.exec(
    `insert into membership_capabilities (membership_id, capability) values ${values};`,
  );
}

async function placementOf(appId = APP) {
  const [row] = await db
    .select({
      teamId: appsTable.teamId,
      folderId: appsTable.folderId,
      projectId: appsTable.projectId,
      environmentId: appsTable.environmentId,
    })
    .from(appsTable)
    .where(eq(appsTable.id, appId));
  return row;
}

test("move_apps alone files an app into a folder and pulls it back out", async () => {
  await asMover(() => moveAppToFolder(APP, MY_FOLDER));
  assert.equal(
    (await placementOf()).folderId,
    MY_FOLDER,
    "the app landed in the folder",
  );

  await asMover(() => moveAppToFolder(APP, null));
  assert.equal((await placementOf()).folderId, null, "and came back out");
});

test("move_apps alone moves an app into a project, between its environments, and out", async () => {
  await asMover(() => moveAppToProject(APP, PROJECT));
  const filed = await placementOf();
  assert.equal(filed.projectId, PROJECT);
  assert.equal(
    filed.environmentId,
    ENV_MAIN,
    "entering a project lands in its default environment",
  );

  await asMover(() => moveAppToEnvironment(APP, ENV_SIDE));
  assert.equal((await placementOf()).environmentId, ENV_SIDE);

  await asMover(() => moveAppToProject(APP, null));
  const out = await placementOf();
  assert.equal(out.projectId, null);
  assert.equal(
    out.environmentId,
    null,
    "leaving the project leaves its environment too",
  );
});

test("move_apps alone moves a whole selection at once", async () => {
  await asMover(() => moveAppsToFolder([APP, APP_2], MY_FOLDER));
  assert.equal((await placementOf(APP)).folderId, MY_FOLDER);
  assert.equal((await placementOf(APP_2)).folderId, MY_FOLDER);
});

test("a selection moves between folders someone may move Apps in, without the team permission", async () => {
  await asOwner(() => moveAppsToFolder([APP, APP_2], THEIR_FOLDER));
  await setCaps([]);
  await db
    .update(foldersTable)
    .set({ ownerUserId: USER_1 })
    .where(eq(foldersTable.id, MY_FOLDER));
  await db.insert(folderGrants).values(
    [MY_FOLDER, THEIR_FOLDER].flatMap((folderId) =>
      (["view", "move_apps"] as const).map((capability) => ({
        folderId,
        userId: MOVER,
        capability,
      })),
    ),
  );
  await asMover(() => moveAppsToFolder([APP, APP_2], MY_FOLDER));
  assert.equal((await placementOf(APP_2)).folderId, MY_FOLDER);
  await assert.rejects(
    () => asMover(() => moveAppsToFolder([APP, APP_2], null)),
    /permission/i,
    "the top level is the team's",
  );
});

test("filing an app into a folder takes it out of its project, and vice versa", async () => {
  await asMover(() => moveAppToProject(APP, PROJECT));
  await asMover(() => moveAppToFolder(APP, MY_FOLDER));
  const inFolder = await placementOf();
  assert.equal(inFolder.folderId, MY_FOLDER);
  assert.equal(inFolder.projectId, null);
  assert.equal(inFolder.environmentId, null);

  await asMover(() => moveAppToProject(APP, PROJECT));
  const inProject = await placementOf();
  assert.equal(inProject.projectId, PROJECT);
  assert.equal(inProject.folderId, null);
});

test("a folder the mover can't see is not a destination", async () => {
  await assert.rejects(
    () => asMover(() => moveAppToFolder(APP, THEIR_FOLDER)),
    /not found/i,
    "someone else's private folder answers like one that isn't there",
  );
  assert.equal((await placementOf()).folderId, null);
});

test("the other thirty-nine permissions move nothing", async () => {
  await setCaps(ALL_CAPABILITIES.filter((c) => c !== "move_apps"));
  for (const [what, run] of [
    ["into a folder", () => moveAppToFolder(APP, MY_FOLDER)],
    ["in bulk", async () => void (await moveAppsToFolder([APP], MY_FOLDER))],
    ["into a project", () => moveAppToProject(APP, PROJECT)],
    ["into an environment", () => moveAppToEnvironment(APP, ENV_SIDE)],
  ] as const) {
    await assert.rejects(
      () => asMover(run),
      /permission|not found/i,
      `${what} went through without move_apps`,
    );
  }
  const still = await placementOf();
  assert.equal(still.folderId, null);
  assert.equal(still.projectId, null);
});

test("a transfer to another team also needs manage_env - the variables travel with it", async () => {
  await assert.rejects(
    () => asMover(() => transferAppToTeam(APP, TEAM_B)),
    /permission/i,
    "move_apps alone must not carry an app's secrets into another team",
  );
  assert.equal((await placementOf()).teamId, TEAM_A);

  await setCaps(["move_apps", "manage_env"]);
  await asMover(() => transferAppToTeam(APP, TEAM_B));
  assert.equal(
    (await placementOf()).teamId,
    TEAM_B,
    "with both, the app lands in the other team",
  );
});

test("a team the mover doesn't belong to is not a destination", async () => {
  await setCaps(["move_apps", "manage_env"]);
  await pg.exec(`delete from memberships where id = 'mem_mover_b';`);
  await assert.rejects(
    () => asMover(() => transferAppToTeam(APP, TEAM_B)),
    /not a member/i,
  );
  assert.equal((await placementOf()).teamId, TEAM_A);
});

test("the transfer picker offers exactly the teams the mover may move INTO", async () => {
  await setCaps(["move_apps", "manage_env"]);
  const info = await asMover(() => appTransferInfo(APP));
  assert.deepEqual(
    info.targets.map((t) => t.id),
    [TEAM_B],
    "only the other team the mover holds move_apps in",
  );
});

test("a bulk move refuses an app a migration is still writing", async () => {
  await db
    .update(appsTable)
    .set({ migrationRunId: "mig_run_1" })
    .where(eq(appsTable.id, APP_2));

  await assert.rejects(
    () => asMover(() => moveAppToFolder(APP_2, MY_FOLDER)),
    /still being brought over/,
  );
  await assert.rejects(
    () => asMover(() => moveAppsToFolder([APP, APP_2], MY_FOLDER)),
    /still being brought over/,
  );
  assert.equal(
    (await placementOf(APP)).folderId,
    null,
    "and the rest of the selection stayed where it was",
  );
});

test("a project or environment a migration is still writing is no destination", async () => {
  await db
    .update(projectsTable)
    .set({ migrationRunId: "mig_run_1" })
    .where(eq(projectsTable.id, PROJECT));
  await assert.rejects(
    () => asMover(() => moveAppToProject(APP, PROJECT)),
    /still being brought over/,
  );
  await db
    .update(projectsTable)
    .set({ migrationRunId: null })
    .where(eq(projectsTable.id, PROJECT));

  await db
    .update(environmentsTable)
    .set({ migrationRunId: "mig_run_1" })
    .where(eq(environmentsTable.id, ENV_SIDE));
  await assert.rejects(
    () => asMover(() => moveAppToEnvironment(APP, ENV_SIDE)),
    /still being brought over/,
  );

  const still = await placementOf();
  assert.equal(still.projectId, null);
  assert.equal(still.environmentId, null);
});

test("an app moved away from a database it points at says so in Activity", async () => {
  await seedDatabase(db, { id: "db_main", name: "main" });
  await insertEnvVars(db as unknown as Parameters<typeof insertEnvVars>[0], [
    {
      id: "env_db",
      appId: APP,
      key: "DATABASE_URL",
      valueEnc: encryptSecret("postgres://u:p@db-main:5432/app"),
      targets: ["production", "preview"],
      type: "plain",
      note: null,
      databaseId: null,
      databaseUnlinked: false,
      createdByUserId: null,
      updatedByUserId: null,
      createdAt: T0,
      updatedAt: T0,
    },
  ]);
  await asMover(() => moveAppToProject(APP, PROJECT));
  const warned = await db
    .select({ key: activities.messageKey })
    .from(activities)
    .where(eq(activities.messageKey, "folders.lostNeighbours"));
  assert.equal(warned.length, 1);
});

const asOwner = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

async function connect(appId: string, databaseId: string) {
  await insertEnvVars(db as unknown as Parameters<typeof insertEnvVars>[0], [
    {
      id: `env_${appId}_${databaseId}`,
      appId,
      key: "DATABASE_URL",
      valueEnc: encryptSecret("postgres://u:p@db-main:5432/app"),
      targets: ["production"],
      type: "secret",
      note: null,
      databaseId,
      databaseUnlinked: false,
      createdByUserId: null,
      updatedByUserId: null,
      createdAt: T0,
      updatedAt: T0,
    },
  ]);
}

const databaseAt = async (id: string) =>
  (
    await db
      .select({ environmentId: databasesTable.environmentId })
      .from(databasesTable)
      .where(eq(databasesTable.id, id))
  )[0]?.environmentId;

const entries = async (key: string) =>
  (
    await db
      .select({ id: activities.id })
      .from(activities)
      .where(eq(activities.messageKey, key))
  ).length;

test("a database only this app uses follows it into an environment and back out", async () => {
  await seedDatabase(db, { id: "db_main", name: "main", status: "stopped" });
  await connect(APP, "db_main");
  await asOwner(async () => {
    await moveAppToProject(APP, PROJECT);
    assert.equal(await databaseAt("db_main"), ENV_MAIN);
    await moveAppToEnvironment(APP, ENV_SIDE);
    assert.equal(await databaseAt("db_main"), ENV_SIDE);
    await moveAppToFolder(APP, MY_FOLDER);
    assert.equal(await databaseAt("db_main"), null);
  });
  assert.equal(await entries("projects.databaseFollowed"), 3);
  assert.equal(await entries("folders.lostNeighbours"), 0);
});

test("a database another app still uses stays, until the last one moves", async () => {
  await seedDatabase(db, { id: "db_main", name: "main", status: "stopped" });
  await connect(APP, "db_main");
  await connect(APP_2, "db_main");
  await asOwner(async () => {
    await moveAppToProject(APP, PROJECT);
    assert.equal(await databaseAt("db_main"), null);
    assert.equal(await entries("folders.lostNeighbours"), 1);
    await moveAppToProject(APP_2, PROJECT);
    assert.equal(await databaseAt("db_main"), ENV_MAIN);
  });
  assert.equal(await entries("folders.lostNeighbours"), 1);
});

test("apps moved together take the database they share", async () => {
  await seedDatabase(db, { id: "db_main", name: "main", status: "stopped" });
  await connect(APP, "db_main");
  await connect(APP_2, "db_main");
  await db.update(appsTable).set({
    projectId: PROJECT,
    environmentId: ENV_MAIN,
  });
  await db.update(databasesTable).set({ environmentId: ENV_MAIN });
  await asOwner(() => moveAppsToFolder([APP, APP_2], MY_FOLDER));
  assert.equal(await databaseAt("db_main"), null);
});

test("a database stays where its name is taken at the destination", async () => {
  await seedDatabase(db, { id: "db_main", name: "main", status: "stopped" });
  await connect(APP, "db_main");
  await seedApp(db, {
    id: "prj_clash",
    slug: "clash",
    projectId: PROJECT,
    environmentId: ENV_MAIN,
    compose: "services:\n  db-main:\n    image: postgres\n",
  });
  await asOwner(() => moveAppToProject(APP, PROJECT));
  assert.equal((await placementOf()).environmentId, ENV_MAIN);
  assert.equal(await databaseAt("db_main"), null);
  assert.equal(await entries("folders.lostNeighbours"), 1);
});
