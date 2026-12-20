import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { runWithIdentity } from "../auth/request-context";
import { makeTestDb, truncateAll, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb, getDb } from "../db/client";
import { extensionDecisions } from "../db/schema/control-plane/extensions";
import { instanceSettings } from "../db/schema/control-plane/instance";
import { projects } from "../db/schema/control-plane/projects";
import { seedApp, seedServer } from "../data/app-graph-test-helpers";
import { seedDatabase } from "../data/backup-test-helpers";
import {
  seedIdentity,
  TEAM_A,
  TEAM_B,
  USER_1,
} from "../data/identity-test-helpers";
import { updateMember } from "../data/members/assignment";
import { ensureTeamRoles } from "../data/roles/builtin-roles";
import { createRole, updateRole } from "../data/roles/role-editing";
import { nowIso } from "../ids";
import { packDepx } from "./depx-test-helpers";
import { install } from "./host/host-test-helpers";
import { judge, judgeClick, openRun } from "./judge";

const DEV = "user_dev";
const VIEWER = "user_viewer";
const T0 = "2026-01-01T00:00:00.000Z";
const APP = "ext.rch.app";
const DB = "ext.rch.db";
const PROJ = "ext.rch.project";
const BARE = "ext.rch.bare";

const resource = (name: string) => ({
  name,
  label: name,
  reach: "resource",
  defaults: { owner: true, member: true, viewer: false },
});

const depx = () =>
  packDepx({
    slug: "rch",
    name: "Reach",
    permissions: ["apps.read"],
    user_permissions: [APP, DB, PROJ, BARE].map(resource),
    actions: {
      "rch.app": { permission: APP, resource: { app: "appId" } },
      "rch.db": { permission: DB, resource: { database: "databaseId" } },
      "rch.project": { permission: PROJ, resource: { project: "projectId" } },
      "rch.bare": BARE,
    },
  });

let db: TestDb;
let pg: PGlite;
let installation: string;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  process.env.DEPLO_DATA_DIR = mkdtempSync(join(tmpdir(), "deplo-reach-"));
  await truncateAll(pg);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: DEV, teamId: TEAM_A, role: "member", isInstanceAdmin: false },
      { id: VIEWER, teamId: TEAM_A, role: "viewer", isInstanceAdmin: false },
      { id: "user_b", teamId: TEAM_B, role: "owner", isInstanceAdmin: false },
    ],
  });
  await db.insert(instanceSettings).values({
    id: "default",
    experimentalFeaturesEnabled: true,
    updatedAt: nowIso(),
  });
  await seedServer(db);
  for (const id of ["prc_in", "prc_out"])
    await db.insert(projects).values({
      id,
      teamId: TEAM_A,
      name: id,
      slug: id,
      createdAt: T0,
      updatedAt: T0,
    });
  await seedApp(db, { id: "app_in", projectId: "prc_in" });
  await seedApp(db, { id: "app_out", projectId: "prc_out" });
  await seedApp(db, { id: "app_b", teamId: TEAM_B });
  await seedDatabase(db, { id: "db_a" });
  await ensureTeamRoles(getDb(), TEAM_A);
  installation = await install(depx());
});

/** Clicks a function in team A: null when filter 3 lets it through, else its logged reason. */
async function click(userId: string, fn: string, input: unknown) {
  const run = await openRun({
    installationId: installation,
    trigger: "ui",
    teamId: TEAM_A,
    mainAction: fn,
    userId,
  });
  await judgeClick(run, input).catch(() => {});
  const [d] = await db
    .select()
    .from(extensionDecisions)
    .where(eq(extensionDecisions.runId, run.id));
  return d;
}
const reason = async (userId: string, fn: string, input: unknown) =>
  (await click(userId, fn, input)).reason;

/** DEV's role reaches only the project prc_in, with every function permission. */
async function limitDev(): Promise<string> {
  return runWithIdentity({ userId: USER_1, teamId: TEAM_A }, async () => {
    const role = await createRole({
      name: "Site dev",
      capabilities: ["view"],
      extensionPermissions: [APP, DB, PROJ, BARE],
      scope: { projectIds: ["prc_in"] },
    });
    await updateMember({ userId: DEV, roleId: role.id });
    return role.id;
  });
}

const OUT = "the person's reach does not cover the resource";

test("a limited role passes on a resource inside its reach and nowhere else", async () => {
  await limitDev();
  assert.equal(await reason(DEV, "rch.app", { appId: "app_in" }), null);
  assert.equal(await reason(DEV, "rch.app", { appId: "app_out" }), OUT);
  assert.equal(await reason(DEV, "rch.app", { appId: "app_b" }), OUT);
  assert.equal(await reason(DEV, "rch.project", { projectId: "prc_in" }), null);
  assert.equal(await reason(DEV, "rch.project", { projectId: "prc_out" }), OUT);
  // A limited role reaches no database, as Deplo's own database reads answer it.
  assert.equal(await reason(DEV, "rch.db", { databaseId: "db_a" }), OUT);
  // Without an input field, a resource permission still asks for the whole team.
  assert.equal(
    await reason(DEV, "rch.bare", {}),
    "the person's role reaches only part of the team",
  );
});

test("a whole-team holder reaches every resource of the team, and none of another", async () => {
  assert.equal(await reason(DEV, "rch.app", { appId: "app_out" }), null);
  assert.equal(await reason(DEV, "rch.db", { databaseId: "db_a" }), null);
  assert.equal(
    await reason(DEV, "rch.project", { projectId: "prc_out" }),
    null,
  );
  assert.equal(await reason(DEV, "rch.bare", {}), null);
  assert.equal(await reason(DEV, "rch.app", { appId: "app_b" }), OUT);
  // Holding the reach is not enough: the viewer's role was never given the permission.
  assert.equal(
    await reason(VIEWER, "rch.app", { appId: "app_in" }),
    "the person lacks the function's permission",
  );
});

test("a missing or non-string field is FORBIDDEN, judged before any input check", async () => {
  for (const input of [null, {}, { appId: 7 }, { appId: "" }, "app_in"])
    assert.equal(await reason(DEV, "rch.app", input), OUT, String(input));
});

test("the decision log keeps the function's permission as a string", async () => {
  const d = await click(DEV, "rch.app", { appId: "app_in" });
  assert.equal(d.userPermission, APP);
  assert.equal(d.action, "rch.app");
  assert.equal(d.decision, "allow");
});

test("each later call of the run re-checks the resource its click named", async () => {
  const role = await limitDev();
  const run = await openRun({
    installationId: installation,
    trigger: "ui",
    teamId: TEAM_A,
    mainAction: "rch.app",
    userId: DEV,
  });
  await judgeClick(run, { appId: "app_in" });
  await judge(run, { action: "apps.read", teamId: TEAM_A });
  // The role moves to the other project: the run's next call is refused.
  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    updateRole({
      id: role,
      name: "Site dev",
      scope: { projectIds: ["prc_out"] },
    }),
  );
  await assert.rejects(judge(run, { action: "apps.read", teamId: TEAM_A }));
  const logged = await db
    .select({ reason: extensionDecisions.reason })
    .from(extensionDecisions)
    .where(eq(extensionDecisions.runId, run.id))
    .orderBy(extensionDecisions.seq);
  assert.deepEqual(
    logged.map((r) => r.reason),
    [null, null, OUT],
  );
});
