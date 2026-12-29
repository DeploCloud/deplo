import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import {
  appGrants,
  environmentGrants,
  folderGrants,
  projectGrants,
} from "../../db/schema/control-plane/access-control";
import { activities } from "../../db/schema/control-plane/activity";
import {
  environments,
  folders,
  projects,
} from "../../db/schema/control-plane/projects";
import { seedApp } from "../app-graph-test-helpers";
import { TEAM_A, TEAM_B } from "../identity-test-helpers";
import {
  ADMIN,
  APP_IN_PRC,
  DEV,
  FLD_IN,
  PRC_IN,
  T0,
  as,
  setupRoleScope,
} from "../role-scope/role-scope-test-helpers";
import {
  clearNodeGrants,
  handOverFolders,
  recordFoldersHanded,
} from "./grants";

const h = setupRoleScope();

const folder = (id: string, teamId: string, ownerUserId: string) => ({
  id,
  teamId,
  name: id,
  parentId: null,
  color: null,
  ownerUserId,
  projectId: null,
  createdAt: T0,
  updatedAt: T0,
});

async function seedTeamB(): Promise<void> {
  await h.db.insert(projects).values({
    id: "prc_b",
    teamId: TEAM_B,
    name: "B",
    slug: "b",
    createdAt: T0,
    updatedAt: T0,
  });
  await h.db.insert(folders).values(folder("fld_b", TEAM_B, DEV));
  await seedApp(h.db, { id: "prj_b", teamId: TEAM_B, slug: "b-app" });
}

test("clearing a member's grants in one team leaves their other teams and other members alone", async () => {
  await seedTeamB();
  const grant = { userId: DEV, capability: "view" };
  await h.db.insert(projectGrants).values([
    { ...grant, projectId: PRC_IN },
    { ...grant, projectId: "prc_b" },
    { ...grant, userId: ADMIN, projectId: PRC_IN },
  ]);
  await h.db.insert(folderGrants).values([
    { ...grant, folderId: FLD_IN },
    { ...grant, folderId: "fld_b" },
  ]);
  await h.db.insert(appGrants).values([
    { ...grant, appId: APP_IN_PRC },
    { ...grant, appId: "prj_b" },
  ]);
  const env = (id: string, projectId: string) => ({
    id,
    projectId,
    name: id,
    slug: id,
    kind: "production",
    position: 0,
    createdAt: T0,
    updatedAt: T0,
  });
  await h.db
    .insert(environments)
    .values([env("environ_in", PRC_IN), env("environ_b", "prc_b")]);
  await h.db.insert(environmentGrants).values([
    { ...grant, environmentId: "environ_in" },
    { ...grant, environmentId: "environ_b" },
  ]);

  await getDb().transaction((tx) => clearNodeGrants(tx, DEV, TEAM_A));

  const left = async <T extends { userId: string }>(rows: Promise<T[]>) =>
    (await rows).map((r) => Object.values(r).join(":")).sort();
  assert.deepEqual(await left(h.db.select().from(projectGrants)), [
    `prc_b:${DEV}:view`,
    `${PRC_IN}:${ADMIN}:view`,
  ]);
  assert.deepEqual(await left(h.db.select().from(folderGrants)), [
    `fld_b:${DEV}:view`,
  ]);
  assert.deepEqual(await left(h.db.select().from(appGrants)), [
    `prj_b:${DEV}:view`,
  ]);
  assert.deepEqual(await left(h.db.select().from(environmentGrants)), [
    `environ_b:${DEV}:view`,
  ]);
});

test("a leaving member's folders go to the new owner in that team only", async () => {
  await seedTeamB();
  await h.db.insert(folders).values(folder("fld_dev", TEAM_A, DEV));

  const moved = await getDb().transaction((tx) =>
    handOverFolders(tx, DEV, TEAM_A, ADMIN),
  );
  assert.equal(moved, 1);
  const owner = async (id: string) =>
    (
      await h.db
        .select({ owner: folders.ownerUserId })
        .from(folders)
        .where(eq(folders.id, id))
    )[0]?.owner;
  assert.equal(await owner("fld_dev"), ADMIN);
  assert.equal(await owner("fld_b"), DEV, "another team's folder moved");

  await as(ADMIN, () => recordFoldersHanded(DEV, TEAM_A, 0));
  assert.equal((await h.db.select().from(activities)).length, 0);
  await as(ADMIN, () => recordFoldersHanded(DEV, TEAM_A, moved));
  const [entry] = await h.db.select().from(activities);
  assert.equal(entry.teamId, TEAM_A);
  assert.match(entry.message, /^1 folder @u_dev owned now belong/);
});
