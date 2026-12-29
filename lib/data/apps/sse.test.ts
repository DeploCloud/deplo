import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";

process.env.DEPLO_DATA_DIR = mkdtempSync(join(tmpdir(), "deplo-sse-"));

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { seedIdentity, TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import {
  seedServer,
  seedApp,
  seedDeployment,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";
import { eq } from "drizzle-orm";
import {
  pubSub,
  publishAppChanged,
  publishTeamChanged,
} from "../../graphql/pubsub";
import { setFolderGrant } from "../folders/access";
import { runWithIdentity } from "../../auth/request-context";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import {
  folders as foldersTable,
  projects as projectsTable,
} from "../../db/schema/control-plane/projects";
import { ALL_CAPABILITIES } from "../../types/identity";
import {
  appStatusStream,
  appsStatusStream,
  activeDeploymentsStream,
  shellPulseStream,
} from "../../graphql/types/app/app-subscriptions";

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
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table projects, users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  await seedServer(db);
});

test("appStatusStream yields the initial snapshot + multiple change pings (cookie-free)", async () => {
  await seedApp(db, {
    id: "prj_1",
    slug: "alpha",
    teamId: TEAM_A,
    status: "active",
  });

  const gen = appStatusStream("alpha", TEAM_A, USER_1);

  const first = await gen.next();
  assert.equal(first.done, false);
  assert.equal(first.value.id, "prj_1");
  assert.equal(first.value.slug, "alpha");

  const p1 = gen.next();
  publishAppChanged("prj_1");
  const second = await p1;
  assert.equal(second.done, false);
  assert.equal(second.value.id, "prj_1");

  const p2 = gen.next();
  publishAppChanged("prj_1");
  const third = await p2;
  assert.equal(third.done, false);
  assert.equal(third.value.id, "prj_1");

  await gen.return(undefined as never);
});

test("appStatusStream rejects an unknown slug / wrong team", async () => {
  await seedApp(db, {
    id: "prj_1",
    slug: "alpha",
    teamId: TEAM_A,
    status: "active",
  });
  await assert.rejects(
    () => appStatusStream("nope", TEAM_A, USER_1).next(),
    /App not found/,
  );
  await assert.rejects(
    () => appStatusStream("alpha", "team_other", USER_1).next(),
    /App not found/,
  );
  await assert.rejects(
    () => appStatusStream("alpha", null, USER_1).next(),
    /App not found/,
  );
});

test("appStatusStream ends when the project is deleted mid-stream", async () => {
  await seedApp(db, {
    id: "prj_1",
    slug: "alpha",
    teamId: TEAM_A,
    status: "active",
  });
  const gen = appStatusStream("alpha", TEAM_A, USER_1);
  await gen.next();
  const p = gen.next();
  await pg.exec(`delete from apps where id = 'prj_1';`);
  publishAppChanged("prj_1");
  const next = await p;
  assert.equal(next.done, true, "generator ends when the project vanishes");
});

test("a project scope holds on EVERY tick of the stream, not just the first", async () => {
  await db.insert(projectsTable).values({
    id: "prc_out",
    teamId: TEAM_A,
    name: "Out",
    slug: "out",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
  await seedApp(db, {
    id: "prj_1",
    slug: "alpha",
    teamId: TEAM_A,
    status: "active",
    projectId: "prc_out",
  });

  const token = {
    id: "tok_test",
    capabilities: [...ALL_CAPABILITIES],
    scope: {
      teamIds: [TEAM_A],
      wholeTeamIds: [],
      projectIds: ["prc_in"],
      folderIds: [],
      appIds: [],
      appProjectIds: [],
    },
    instanceAdmin: false,
  };
  const asScoped = <T>(fn: () => T) =>
    runWithIdentity({ userId: USER_1, teamId: TEAM_A, token }, fn);

  const gen = asScoped(() => appStatusStream("alpha", TEAM_A, USER_1));
  await assert.rejects(() => asScoped(() => gen.next()), /App not found/);

  const ok = {
    id: "tok_test",
    capabilities: [...ALL_CAPABILITIES],
    scope: {
      teamIds: [TEAM_A],
      wholeTeamIds: [],
      projectIds: ["prc_out"],
      folderIds: [],
      appIds: [],
      appProjectIds: [],
    },
    instanceAdmin: false,
  };
  const asOk = <T>(fn: () => T) =>
    runWithIdentity({ userId: USER_1, teamId: TEAM_A, token: ok }, fn);
  const gen2 = asOk(() => appStatusStream("alpha", TEAM_A, USER_1));
  assert.equal((await asOk(() => gen2.next())).value.id, "prj_1");
  const pending = asOk(() => gen2.next());
  publishAppChanged("prj_1");
  assert.equal((await pending).value.id, "prj_1");
  await asOk(() => gen2.return(undefined as never));
});

test("a member who can't see the folder can't watch the app inside it", async () => {
  await pg.exec(`truncate table users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [
      { id: "u_folder_owner", teamId: TEAM_A, role: "owner" },
      {
        id: "u_outsider",
        teamId: TEAM_A,
        role: "member",
        isInstanceAdmin: false,
        capabilities: ["view", "create_apps", "deploy_apps", "manage_env"],
      },
    ],
  });
  await db.insert(foldersTable).values({
    id: "fld_private",
    teamId: TEAM_A,
    name: "Private",
    parentId: null,
    color: null,
    ownerUserId: "u_folder_owner",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
  await seedApp(db, {
    id: "prj_1",
    slug: "alpha",
    teamId: TEAM_A,
    status: "active",
  });
  await db
    .update(appsTable)
    .set({ folderId: "fld_private" })
    .where(eq(appsTable.id, "prj_1"));

  await assert.rejects(
    () => appStatusStream("alpha", TEAM_A, "u_outsider").next(),
    /App not found/,
    "the status stream leaked an app inside a folder the member can't see",
  );

  assert.equal(
    (await appStatusStream("alpha", TEAM_A, "u_folder_owner").next()).value.id,
    "prj_1",
  );
  await runWithIdentity({ userId: "u_folder_owner", teamId: TEAM_A }, () =>
    setFolderGrant("fld_private", "u_outsider", ["view_logs"]),
  );
  assert.equal(
    (await appStatusStream("alpha", TEAM_A, "u_outsider").next()).value.id,
    "prj_1",
    "a grantee watches it like any other app",
  );
});

test("an app moved into a folder the watcher can't see ends their stream", async () => {
  await pg.exec(`truncate table users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [
      { id: "u_folder_owner", teamId: TEAM_A, role: "owner" },
      {
        id: "u_outsider",
        teamId: TEAM_A,
        role: "member",
        isInstanceAdmin: false,
        capabilities: ["view", "create_apps", "deploy_apps"],
      },
    ],
  });
  await db.insert(foldersTable).values({
    id: "fld_private",
    teamId: TEAM_A,
    name: "Private",
    parentId: null,
    color: null,
    ownerUserId: "u_folder_owner",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
  await seedApp(db, {
    id: "prj_1",
    slug: "alpha",
    teamId: TEAM_A,
    status: "active",
  });

  const gen = appStatusStream("alpha", TEAM_A, "u_outsider");
  assert.equal((await gen.next()).value.id, "prj_1");

  const pending = gen.next();
  await db
    .update(appsTable)
    .set({ folderId: "fld_private" })
    .where(eq(appsTable.id, "prj_1"));
  publishAppChanged("prj_1");
  assert.equal(
    (await pending).done,
    true,
    "the stream must end, not keep feeding",
  );
});

test("activeDeploymentsStream counts in-flight builds and only pushes on change", async () => {
  await seedApp(db, {
    id: "prj_1",
    slug: "alpha",
    teamId: TEAM_A,
    status: "active",
  });
  await seedDeployment(db, { id: "dep_1", appId: "prj_1", status: "building" });
  await seedDeployment(db, { id: "dep_2", appId: "prj_1", status: "queued" });
  await seedDeployment(db, { id: "dep_3", appId: "prj_1", status: "ready" });

  const gen = activeDeploymentsStream(TEAM_A, USER_1);
  assert.equal((await gen.next()).value, 2);

  const pending = gen.next();
  await pg.exec(`update deployments set status = 'ready' where id = 'dep_1';`);
  publishAppChanged("prj_1");
  assert.equal((await pending).value, 1);

  await pg.exec(
    `update deployments set status = 'canceled' where id = 'dep_2';`,
  );
  const drained = gen.next();
  publishAppChanged("prj_1");
  assert.equal((await drained).value, 0);

  await gen.return(undefined as never);
});

test("an App's change wakes only its own team's tabs", async () => {
  await seedApp(db, { id: "prj_1", slug: "alpha", teamId: TEAM_A });
  await seedApp(db, { id: "prj_2", slug: "beta", teamId: TEAM_B });

  const sub = pubSub.subscribe("appActivity", TEAM_A)[Symbol.asyncIterator]();
  const woke = sub.next();
  publishAppChanged("prj_2");
  publishAppChanged("prj_1");
  assert.equal((await woke).value, "prj_1");
  await sub.return?.();
});

test("a build inside a folder the member can't see is not counted", async () => {
  await pg.exec(`truncate table users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [
      { id: "u_folder_owner", teamId: TEAM_A, role: "owner" },
      {
        id: "u_outsider",
        teamId: TEAM_A,
        role: "member",
        isInstanceAdmin: false,
        capabilities: ["view", "create_apps", "deploy_apps"],
      },
    ],
  });
  await db.insert(foldersTable).values({
    id: "fld_private",
    teamId: TEAM_A,
    name: "Private",
    parentId: null,
    color: null,
    ownerUserId: "u_folder_owner",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
  await seedApp(db, {
    id: "prj_1",
    slug: "alpha",
    teamId: TEAM_A,
    status: "active",
  });
  await db
    .update(appsTable)
    .set({ folderId: "fld_private" })
    .where(eq(appsTable.id, "prj_1"));
  await seedDeployment(db, { id: "dep_1", appId: "prj_1", status: "building" });

  assert.equal(
    (await activeDeploymentsStream(TEAM_A, "u_outsider").next()).value,
    0,
  );
  assert.equal(
    (await activeDeploymentsStream(TEAM_A, "u_folder_owner").next()).value,
    1,
  );
});

test("appsStatusStream carries a list on one stream, and an app moved out of reach drops out alone", async () => {
  await pg.exec(`truncate table users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [
      { id: "u_folder_owner", teamId: TEAM_A, role: "owner" },
      {
        id: "u_outsider",
        teamId: TEAM_A,
        role: "member",
        isInstanceAdmin: false,
        capabilities: ["view", "create_apps", "deploy_apps"],
      },
    ],
  });
  await db.insert(foldersTable).values({
    id: "fld_private",
    teamId: TEAM_A,
    name: "Private",
    parentId: null,
    color: null,
    ownerUserId: "u_folder_owner",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
  for (const [id, slug] of [
    ["prj_1", "alpha"],
    ["prj_2", "beta"],
    ["prj_3", "hidden"],
  ])
    await seedApp(db, { id, slug, teamId: TEAM_A, status: "active" });
  await db
    .update(appsTable)
    .set({ folderId: "fld_private" })
    .where(eq(appsTable.id, "prj_3"));

  const gen = appsStatusStream(
    ["alpha", "hidden", "nope", "beta"],
    TEAM_A,
    "u_outsider",
  );
  const first = [(await gen.next()).value.id, (await gen.next()).value.id];
  assert.deepEqual(
    first,
    ["prj_1", "prj_2"],
    "the folder-hidden app is skipped",
  );

  const p1 = gen.next();
  publishAppChanged("prj_3");
  publishAppChanged("prj_2");
  assert.equal(
    (await p1).value.id,
    "prj_2",
    "a hidden app's ping never comes through",
  );

  await db
    .update(appsTable)
    .set({ folderId: "fld_private" })
    .where(eq(appsTable.id, "prj_1"));
  const p2 = gen.next();
  publishAppChanged("prj_1");
  publishAppChanged("prj_2");
  assert.equal(
    (await p2).value.id,
    "prj_2",
    "the moved app drops out, the other stays live",
  );

  assert.equal((await gen.return(undefined as never)).done, true);
});

test("appsStatusStream refuses no team and ends at once when nothing is visible", async () => {
  await seedApp(db, {
    id: "prj_1",
    slug: "alpha",
    teamId: TEAM_A,
    status: "active",
  });
  await assert.rejects(
    () => appsStatusStream(["alpha"], null, USER_1).next(),
    /App not found/,
  );
  assert.equal(
    (await appsStatusStream(["alpha"], "team_other", USER_1).next()).done,
    true,
  );
});

test("shellPulse carries the deploy count and only the active team's changes", async () => {
  await seedApp(db, {
    id: "prj_1",
    slug: "alpha",
    teamId: TEAM_A,
    status: "active",
  });
  await seedDeployment(db, { id: "dep_1", appId: "prj_1", status: "building" });

  const gen = shellPulseStream(TEAM_A, USER_1);
  assert.deepEqual((await gen.next()).value, {
    activeDeployments: 1,
    changed: null,
    changedBy: null,
  });

  const next = gen.next();
  publishTeamChanged(TEAM_B, "activity", "u_other");
  publishTeamChanged(TEAM_A, "backup");
  assert.deepEqual((await next).value, {
    activeDeployments: 1,
    changed: "backup",
    changedBy: null,
  });

  const counted = gen.next();
  await pg.exec(`update deployments set status = 'ready' where id = 'dep_1';`);
  publishAppChanged("prj_1");
  assert.deepEqual((await counted).value, {
    activeDeployments: 0,
    changed: null,
    changedBy: null,
  });

  const acted = gen.next();
  publishTeamChanged(TEAM_A, "activity", USER_1);
  assert.equal((await acted).value.changedBy, USER_1);
  await gen.return(undefined as never);
});

test("shellPulse ends once its reader is no longer in the team", async () => {
  const gen = shellPulseStream(TEAM_A, USER_1);
  await gen.next();
  const next = gen.next();
  await pg.exec(`delete from memberships where user_id = '${USER_1}';`);
  publishTeamChanged(TEAM_A, "activity", "u_other");
  assert.equal((await next).done, true);
});

test("a change between a stream's first answer and its next pull is not lost", async () => {
  for (const [id, slug] of [
    ["prj_1", "alpha"],
    ["prj_2", "beta"],
  ])
    await seedApp(db, { id, slug, teamId: TEAM_A, status: "building" });
  const settle = async (id: string) => {
    await db
      .update(appsTable)
      .set({ status: "active" })
      .where(eq(appsTable.id, id));
    publishAppChanged(id);
  };
  const within = (p: Promise<IteratorResult<{ status: string }>>) =>
    Promise.race([
      p.then((r) => r.value.status),
      new Promise((r) => setTimeout(() => r("nothing"), 1000)),
    ]);

  const one = appStatusStream("alpha", TEAM_A, USER_1);
  assert.equal((await one.next()).value.status, "building");
  await settle("prj_1");
  assert.equal(await within(one.next()), "active");
  await one.return();

  // The list reads its Apps one by one: the first may finish while the last is read.
  const list = appsStatusStream(["beta", "alpha"], TEAM_A, USER_1);
  assert.equal((await list.next()).value.status, "building");
  await settle("prj_2");
  assert.equal((await list.next()).value.slug, "alpha");
  assert.equal(await within(list.next()), "active");
  await list.return();
});
