import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { eq, inArray } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import {
  folders as foldersTable,
  projects as projectsTable,
} from "../../db/schema/control-plane/projects";
import { runWithIdentity } from "../../auth/request-context";
import { seedIdentity, TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { seedServer, seedApp } from "../app-graph-test-helpers";
import {
  createFolder,
  deleteFolder,
  listFolders,
  moveAppToFolder,
} from "../folders";
import { setFolderGrant } from "../folders/access";
import { createProject, deleteProject } from "../projects/lifecycle";
import { moveAppToProject, moveAppToEnvironment } from "../projects/placement";
import { createEnvironment } from "../environments";

let db: TestDb;
let pg: PGlite;

const USER_2 = "user_2";

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

const asOwner = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

beforeEach(async () => {
  await pg.query(`truncate table
    activities, environments, team_project_order, project_grants, projects,
    folders, apps, servers,
    membership_capabilities, memberships, users, teams
    restart identity cascade;`);
  await seedIdentity(db, {
    teams: [
      { id: TEAM_A, slug: "alpha" },
      { id: TEAM_B, slug: "beta" },
    ],
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      {
        id: USER_2,
        teamId: TEAM_A,
        role: "member",
        capabilities: ["view", "create_folders", "delete_folders", "move_apps"],
      },
    ],
  });
  await seedServer(db);
});

async function doomed(ids: string[]): Promise<string[]> {
  const rows = await db
    .select({ id: appsTable.id, deletingAt: appsTable.deletingAt })
    .from(appsTable)
    .where(inArray(appsTable.id, ids));
  const alive = new Map(rows.map((r) => [r.id, r.deletingAt] as const));
  return ids.filter((id) => !alive.has(id) || alive.get(id) != null).sort();
}

async function waitGone(ids: string[]): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const rows = await db
      .select({ id: appsTable.id })
      .from(appsTable)
      .where(inArray(appsTable.id, ids));
    if (rows.length === 0) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("the teardown never finished");
}

test("a folder's Delete all apps takes its whole subtree, and nothing else", async () => {
  await asOwner(async () => {
    const top = await createFolder("Top");
    const nested = await createFolder("Nested", null, top.id);
    const other = await createFolder("Other");
    for (const id of ["svc_top", "svc_nested", "svc_other", "svc_loose"]) {
      await seedApp(db, { id, teamId: TEAM_A });
    }
    await moveAppToFolder("svc_top", top.id);
    await moveAppToFolder("svc_nested", nested.id);
    await moveAppToFolder("svc_other", other.id);

    await deleteFolder(top.id, { deleteApps: true });

    assert.deepEqual(
      await doomed(["svc_top", "svc_nested", "svc_other", "svc_loose"]),
      ["svc_nested", "svc_top"],
      "a sibling folder and a top-level app are left alone",
    );
    const left = await db
      .select({ id: foldersTable.id, parentId: foldersTable.parentId })
      .from(foldersTable);
    assert.deepEqual(
      left.map((f) => f.id).sort(),
      [nested.id, other.id].sort(),
    );
    assert.equal(left.find((f) => f.id === nested.id)?.parentId, null);
    await waitGone(["svc_top", "svc_nested"]);
  });
});

test("without the option the folder's apps are kept", async () => {
  await asOwner(async () => {
    const top = await createFolder("Top");
    await seedApp(db, { id: "svc_top", teamId: TEAM_A });
    await moveAppToFolder("svc_top", top.id);

    await deleteFolder(top.id);

    assert.deepEqual(await doomed(["svc_top"]), []);
    const rows = await db
      .select({ id: appsTable.id, folderId: appsTable.folderId })
      .from(appsTable);
    assert.deepEqual(rows, [{ id: "svc_top", folderId: null }]);
  });
});

test("a project's Delete all apps covers every environment and a folder filed under it", async () => {
  await asOwner(async () => {
    const project = await createProject("Shop");
    const other = await createProject("Blog");
    for (const id of ["svc_prod", "svc_staging", "svc_blog"]) {
      await seedApp(db, { id, teamId: TEAM_A });
    }
    const staging = await createEnvironment(project.id, "Staging");
    await moveAppToProject("svc_prod", project.id);
    await moveAppToProject("svc_staging", project.id);
    await moveAppToEnvironment("svc_staging", staging.id);
    await moveAppToProject("svc_blog", other.id);
    const legacy = await createFolder("Legacy");
    await seedApp(db, { id: "svc_legacy", teamId: TEAM_A });
    await moveAppToFolder("svc_legacy", legacy.id);
    await db
      .update(foldersTable)
      .set({ projectId: project.id })
      .where(eq(foldersTable.id, legacy.id));

    await deleteProject(project.id, { deleteApps: true });

    assert.deepEqual(
      await doomed(["svc_prod", "svc_staging", "svc_legacy", "svc_blog"]),
      ["svc_legacy", "svc_prod", "svc_staging"],
      "the other project is untouched",
    );
    assert.deepEqual(
      (await db.select({ id: projectsTable.id }).from(projectsTable)).map(
        (p) => p.id,
      ),
      [other.id],
    );
    await waitGone(["svc_prod", "svc_staging", "svc_legacy"]);
  });
});

test("one app the caller may not delete refuses the whole delete", async () => {
  await seedApp(db, { id: "svc_in", teamId: TEAM_A });
  await runWithIdentity({ userId: USER_2, teamId: TEAM_A }, async () => {
    const folder = await createFolder("Theirs");
    await moveAppToFolder("svc_in", folder.id);

    await assert.rejects(
      () => deleteFolder(folder.id, { deleteApps: true }),
      /permission/i,
    );

    assert.deepEqual(await doomed(["svc_in"]), []);
    assert.equal(
      (await db.select({ id: foldersTable.id }).from(foldersTable)).length,
      1,
    );
    await deleteFolder(folder.id);
    assert.deepEqual(await doomed(["svc_in"]), []);
  });
});

test("deleting a folder with its apps asks for no right to move them", async () => {
  const folder = await asOwner(async () => {
    const top = await createFolder("Top");
    await seedApp(db, { id: "svc_top", teamId: TEAM_A });
    await moveAppToFolder("svc_top", top.id);
    await setFolderGrant(top.id, USER_2, ["delete_folders", "delete_apps"]);
    return top;
  });
  const asMember = <T>(fn: () => Promise<T>) =>
    runWithIdentity({ userId: USER_2, teamId: TEAM_A }, fn);

  await assert.rejects(() => asMember(() => deleteFolder(folder.id)));
  await asMember(() => deleteFolder(folder.id, { deleteApps: true }));

  assert.deepEqual(await db.select().from(foldersTable), []);
  await waitGone(["svc_top"]);
});

test("an app on its way out is not counted in its folder", async () => {
  await asOwner(async () => {
    const top = await createFolder("Top");
    await seedApp(db, { id: "svc_leaving", teamId: TEAM_A });
    await moveAppToFolder("svc_leaving", top.id);
    await db.update(appsTable).set({ deletingAt: "2026-01-01T00:00:00.000Z" });
    assert.equal((await listFolders())[0]!.appCount, 0);
  });
});

test("another team's folder deletes nothing", async () => {
  await seedApp(db, { id: "svc_beta", teamId: TEAM_B });
  const foreign = "fld_beta";
  await db.insert(foldersTable).values({
    id: foreign,
    teamId: TEAM_B,
    name: "Beta",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
  await db
    .update(appsTable)
    .set({ folderId: foreign })
    .where(eq(appsTable.id, "svc_beta"));

  await asOwner(async () => {
    await assert.rejects(
      () => deleteFolder(foreign, { deleteApps: true }),
      /not found/i,
    );
  });
  assert.deepEqual(await doomed(["svc_beta"]), []);
});
