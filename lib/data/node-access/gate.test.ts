import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { folderGrants as folderGrantsTable } from "../../db/schema/control-plane/access-control";
import { folders as foldersTable } from "../../db/schema/control-plane/projects";
import { runWithIdentity } from "../../auth/request-context";
import { seedIdentity, TEAM_A } from "../identity-test-helpers";
import { seedApp, seedServer } from "../app-graph-test-helpers";
import { listAllAppEnv, listEnv, upsertEnv, makeEnvSecret } from "../env";
import {
  deleteSharedVar,
  saveSharedVar,
  makeSharedVarSecret,
} from "../shared-vars/authoring";
import { listSharedVars } from "../shared-vars/team-view";
import type { Capability } from "../../types/identity";

let db: TestDb;
let pg: PGlite;

const T0 = "2026-01-01T00:00:00.000Z";
const ADMIN = "u_admin";
const DEV = "u_dev";
const FLD_PROD = "fld_prod";
const APP_IN_PROD = "prj_in_prod";
const APP_ELSEWHERE = "prj_elsewhere";

const as = <T>(userId: string, fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId, teamId: TEAM_A }, fn);

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(`truncate table
    app_grants, folder_grants, project_grants, shared_env_var_apps, shared_env_var_targets, shared_env_vars,
    env_var_targets, env_vars,
    app_build_method_settings, app_build, apps, folders, projects, servers,
    membership_capabilities, memberships, users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [
      { id: ADMIN, teamId: TEAM_A, role: "owner" },
      {
        id: DEV,
        teamId: TEAM_A,
        role: "member",
        isInstanceAdmin: false,
        capabilities: ["view"] as Capability[],
      },
    ],
  });
  await seedServer(db);
  await db.insert(foldersTable).values({
    id: FLD_PROD,
    teamId: TEAM_A,
    name: "Prod",
    parentId: null,
    color: null,
    ownerUserId: ADMIN,
    projectId: null,
    createdAt: T0,
    updatedAt: T0,
  });
  await seedApp(db, { id: APP_IN_PROD, teamId: TEAM_A, folderId: FLD_PROD });
  await seedApp(db, { id: APP_ELSEWHERE, teamId: TEAM_A });
  await db
    .insert(folderGrantsTable)
    .values({ folderId: FLD_PROD, userId: DEV, capability: "manage_env" });
});

test("a folder grant is enough to write the variables of an app in that folder", async () => {
  await as(DEV, () =>
    upsertEnv({
      appId: APP_IN_PROD,
      key: "DATABASE_URL",
      value: "postgres://x",
      type: "secret",
    }),
  );
  const vars = await as(DEV, () => listEnv(APP_IN_PROD));
  assert.deepEqual(
    vars.map((v) => v.key),
    ["DATABASE_URL"],
  );
});

test("and is enough for nothing else: another app is refused and invisible", async () => {
  await as(DEV, async () => {
    await assert.rejects(
      () =>
        upsertEnv({
          appId: APP_ELSEWHERE,
          key: "SNEAKY",
          value: "1",
          type: "plain",
        }),
      /not found|permission/i,
    );
    assert.deepEqual(await listEnv(APP_ELSEWHERE), []);
  });
});

test("the team's shared-variable library stays closed to a node-only holder", async () => {
  const varId = await as(ADMIN, () =>
    saveSharedVar({
      key: "STRIPE_KEY",
      value: "sk_live_secret",
      type: "secret",
      teamWide: true,
      environmentIds: [],
      projectIds: [],
    }),
  );
  await as(DEV, async () => {
    await assert.rejects(() => listSharedVars(), /permission/i);
    await assert.rejects(() => deleteSharedVar(varId), /permission/i);
  });
});

test("the aggregate Variables tab shows the granted app and no other", async () => {
  await as(ADMIN, () =>
    upsertEnv({
      appId: APP_ELSEWHERE,
      key: "OTHER",
      value: "1",
      type: "plain",
    }),
  );
  await as(DEV, () =>
    upsertEnv({ appId: APP_IN_PROD, key: "MINE", value: "1", type: "plain" }),
  );
  const groups = await as(DEV, () => listAllAppEnv());
  assert.deepEqual(
    groups.map((g) => g.app.id),
    [APP_IN_PROD],
    "a top-level app is no longer waved through for a folder-only holder",
  );
});

test("making variables Secret respects folder and team-wide grants", async () => {
  await as(ADMIN, async () => {
    await upsertEnv({
      appId: APP_IN_PROD,
      key: "ALLOWED",
      value: "v",
      type: "plain",
    });
    await upsertEnv({
      appId: APP_ELSEWHERE,
      key: "DENIED",
      value: "v",
      type: "plain",
    });
  });
  const [allowed] = await as(ADMIN, () => listEnv(APP_IN_PROD));
  const [denied] = await as(ADMIN, () => listEnv(APP_ELSEWHERE));
  await as(DEV, () => makeEnvSecret(allowed.id));
  await assert.rejects(
    () => as(DEV, () => makeEnvSecret(denied.id)),
    /not found|permission/i,
  );
  const shared = await as(ADMIN, () =>
    saveSharedVar({
      key: "SHARED",
      value: "v",
      type: "plain",
      teamWide: true,
      environmentIds: [],
      projectIds: [],
    }),
  );
  await assert.rejects(
    () => as(DEV, () => makeSharedVarSecret(shared)),
    /permission/i,
  );
  assert.equal(
    (await as(ADMIN, () => listEnv(APP_ELSEWHERE)))[0].type,
    "plain",
  );
  assert.equal((await as(ADMIN, () => listSharedVars()))[0].type, "plain");
});
