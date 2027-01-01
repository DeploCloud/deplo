import { test } from "node:test";
import assert from "node:assert/strict";

import { getDb } from "../../db/client";
import { environments, projects } from "../../db/schema/control-plane/projects";
import { seedApp } from "../app-graph-test-helpers";
import { TEAM_A, TEAM_B } from "../identity-test-helpers";
import {
  ADMIN,
  APP_IN_PRC,
  APP_OUT_PRC,
  APP_TOP,
  DEV,
  FLD_IN,
  PRC_IN,
  PRC_OUT,
  ROLE,
  T0,
  as,
  scopeTo,
  setupRoleScope,
} from "../role-scope/role-scope-test-helpers";
import { loadRoleScopes, resolveRoleScope, writeRoleScope } from "./scope";

const h = setupRoleScope();
const GONE = /isn't in this team anymore/;

const environment = (id: string, projectId: string) => ({
  id,
  projectId,
  name: id,
  slug: id,
  kind: "custom",
  gitBranch: "",
  isDefault: false,
  position: 0,
  createdAt: T0,
  updatedAt: T0,
});

async function seedNodes(): Promise<void> {
  await h.db.insert(projects).values({
    id: "prc_b",
    teamId: TEAM_B,
    name: "B",
    slug: "b",
    createdAt: T0,
    updatedAt: T0,
  });
  await h.db
    .insert(environments)
    .values([
      environment("environ_in", PRC_IN),
      environment("environ_out", PRC_OUT),
      environment("environ_b", "prc_b"),
    ]);
  await seedApp(h.db, { id: "prj_b", teamId: TEAM_B, slug: "b-app" });
}

test("a role can't be limited to another team's app or Environment", async () => {
  await seedNodes();
  const resolve = (input: Parameters<typeof resolveRoleScope>[2]) =>
    as(ADMIN, () => resolveRoleScope(TEAM_A, ADMIN, input));

  assert.deepEqual(
    await resolve({
      projectIds: [PRC_IN, PRC_IN],
      environmentIds: ["environ_out"],
      appIds: [APP_TOP],
    }),
    {
      projectIds: [PRC_IN],
      environmentIds: ["environ_out"],
      folderIds: [],
      appIds: [APP_TOP],
    },
  );
  await assert.rejects(() => resolve({ environmentIds: ["environ_b"] }), GONE);
  await assert.rejects(() => resolve({ environmentIds: ["environ_x"] }), GONE);
  await assert.rejects(() => resolve({ appIds: ["prj_b"] }), GONE);
  await assert.rejects(() => resolve({ projectIds: ["prc_b"] }), GONE);
});

test("a limited actor can only hand out what their own role reaches, and never the whole team", async () => {
  await seedNodes();
  await scopeTo(h, { projects: [PRC_IN] });
  const resolve = (input: Parameters<typeof resolveRoleScope>[2]) =>
    as(DEV, () => resolveRoleScope(TEAM_A, DEV, input));

  await resolve({ appIds: [APP_IN_PRC], environmentIds: ["environ_in"] });
  await assert.rejects(() => resolve({ appIds: [APP_OUT_PRC] }), GONE);
  await assert.rejects(
    () => resolve({ environmentIds: ["environ_out"] }),
    GONE,
  );
  await assert.rejects(() => resolve({ folderIds: [FLD_IN] }), GONE);
  await assert.rejects(
    () => resolve(null),
    /can't give a role access to all of it/,
  );
});

test("writing a role's scope replaces the last one, and null clears it", async () => {
  const write = (scope: Parameters<typeof writeRoleScope>[2]) =>
    getDb().transaction((tx) => writeRoleScope(tx, ROLE, scope));
  const load = async () => (await loadRoleScopes(getDb(), [ROLE])).get(ROLE);

  await write({
    projectIds: [PRC_IN],
    environmentIds: [],
    folderIds: [],
    appIds: [APP_TOP],
  });
  await write({
    projectIds: [],
    environmentIds: [],
    folderIds: [FLD_IN],
    appIds: [],
  });
  assert.deepEqual(await load(), {
    projectIds: [],
    environmentIds: [],
    folderIds: [FLD_IN],
    appIds: [],
  });
  await write(null);
  assert.equal(await load(), undefined);
});
