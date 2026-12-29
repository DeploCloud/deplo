import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";

import {
  appGrants,
  folderGrants,
  memberships,
  projectGrants,
} from "../../db/schema/control-plane/access-control";
import { folders, projects } from "../../db/schema/control-plane/projects";
import { TEAM_A, TEAM_B } from "../identity-test-helpers";
import {
  ADMIN,
  APP_IN_CHILD,
  APP_OUT_FLD,
  APP_OUT_PRC,
  DEV,
  FLD_CHILD,
  FLD_IN,
  FLD_OUT,
  PRC_IN,
  PRC_OUT,
  T0,
  scopeTo,
  setupRoleScope,
} from "../role-scope/role-scope-test-helpers";
import {
  appInScope,
  folderInScope,
  memberScopeFor,
  projectFullyInScope,
  projectInScope,
} from "./scope";

const h = setupRoleScope();

const fileFolder = (
  id: string,
  parentId: string | null,
  projectId: string | null,
) =>
  h.db.insert(folders).values({
    id,
    teamId: TEAM_A,
    name: id,
    parentId,
    color: null,
    ownerUserId: ADMIN,
    projectId,
    createdAt: T0,
    updatedAt: T0,
  });

test("an unscoped role reaches the whole team, an emptied scope reaches nothing", async () => {
  const whole = await memberScopeFor(DEV, TEAM_A);
  assert.equal(whole, null);
  assert.equal(appInScope(whole, { id: APP_OUT_FLD, folderId: FLD_OUT }), true);
  assert.equal(projectFullyInScope(whole, PRC_OUT), true);

  await scopeTo(h, {});
  const empty = await memberScopeFor(DEV, TEAM_A);
  assert.notEqual(
    empty,
    null,
    "a scope with nothing left must not read as the whole team",
  );
  assert.equal(
    appInScope(empty, { id: APP_OUT_FLD, folderId: FLD_OUT }),
    false,
  );
  assert.equal(projectInScope(empty, PRC_OUT), false);
  assert.equal(folderInScope(empty, FLD_OUT), false);
});

test("a role's folders reach their subtree, and a ticked app's project is browsable, not writable", async () => {
  await fileFolder("fld_prc", null, PRC_IN);
  await fileFolder("fld_prc_child", "fld_prc", null);
  await scopeTo(h, {
    projects: [PRC_IN],
    folders: [FLD_IN],
    apps: [APP_OUT_PRC],
  });
  const scope = await memberScopeFor(DEV, TEAM_A);

  assert.deepEqual(
    scope?.folderIds.sort(),
    [FLD_CHILD, FLD_IN, "fld_prc", "fld_prc_child"].sort(),
    "the ticked folder's child and the project's folders are in, the rest is not",
  );
  assert.equal(
    appInScope(scope, { id: APP_IN_CHILD, folderId: FLD_CHILD }),
    true,
  );
  assert.equal(
    appInScope(scope, { id: APP_OUT_FLD, folderId: FLD_OUT }),
    false,
  );
  assert.equal(projectInScope(scope, PRC_OUT), true);
  assert.equal(projectFullyInScope(scope, PRC_OUT), false);
  assert.equal(projectFullyInScope(scope, PRC_IN), true);
});

test("a granular member is scoped by their own grants, and only this team's", async () => {
  await h.db
    .update(memberships)
    .set({ granular: true })
    .where(eq(memberships.userId, DEV));
  await h.db.insert(projects).values({
    id: "prc_b",
    teamId: TEAM_B,
    name: "B",
    slug: "b",
    createdAt: T0,
    updatedAt: T0,
  });
  await h.db.insert(projectGrants).values([
    { projectId: PRC_IN, userId: DEV, capability: "view" },
    { projectId: "prc_b", userId: DEV, capability: "view" },
  ]);
  await h.db
    .insert(folderGrants)
    .values({ folderId: FLD_IN, userId: DEV, capability: "view" });
  await h.db
    .insert(appGrants)
    .values({ appId: APP_OUT_PRC, userId: DEV, capability: "view" });

  const scope = await memberScopeFor(DEV, TEAM_A);
  assert.deepEqual(scope?.projectIds, [PRC_IN]);
  assert.deepEqual(scope?.folderIds.sort(), [FLD_CHILD, FLD_IN].sort());
  assert.deepEqual(scope?.appIds, [APP_OUT_PRC]);
  assert.deepEqual(scope?.environmentIds, []);
});
