import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { and, eq } from "drizzle-orm";

import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { activities } from "../../db/schema/control-plane/activity";
import { apps } from "../../db/schema/control-plane/apps";
import { extensionDecisions } from "../../db/schema/control-plane/extensions";
import { users } from "../../db/schema/control-plane/identity";
import { folders } from "../../db/schema/control-plane/projects";
import { TEAM_A, TEAM_B, USER_1 } from "../../data/identity-test-helpers";
import { nowIso } from "../../ids";
import { runWorker } from "../worker-run";
import { stopHost } from "./process";
import {
  APP_A,
  READS,
  install,
  probeDepx,
  seedInstance,
} from "./host-test-helpers";

const WRITES = [
  "folders.create",
  "folders.organize",
  "folders.delete",
  "projects.create",
  "projects.organize",
  "projects.delete",
  "environments.manage",
];
const VIEWER = "user_viewer";
const MEMBER = "user_member";

let db: TestDb;
let pg: PGlite;
let probe: string;
const depx = probeDepx({
  permissions: [...READS, ...WRITES, "cron"],
  actions: { call: "view", create: "create_folders" },
});

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  stopHost();
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await truncateAll(pg);
  await seedInstance(db, [
    { id: VIEWER, teamId: TEAM_A, role: "viewer" },
    { id: MEMBER, teamId: TEAM_A, role: "member" },
  ]);
  probe = await install(depx);
});

type Attempt = { ok: boolean; value?: unknown; code?: string };

// A click by the owner unless told otherwise; "alone" is a cron run, with nobody behind it.
const call = async (
  action: string,
  input: unknown,
  by: "alone" | { userId?: string; fn?: string } = {},
): Promise<Attempt> => {
  const o = await runWorker(
    probe,
    { group: "functions", name: by === "alone" ? "call" : (by.fn ?? "call") },
    by === "alone"
      ? { trigger: "cron", input: { action, input } }
      : {
          trigger: "ui",
          teamId: TEAM_A,
          userId: by.userId ?? USER_1,
          input: { action, input },
        },
  );
  if (!o.ok) return { ok: false, code: (o as { code?: string }).code };
  return o.value as Attempt;
};

const keys = (v: unknown) => Object.keys(v as object).sort();

test("on a click, the organization writes run and a create returns its v1 object", async () => {
  const f = await call("folders.create", { name: "Reports", color: "#3b82f6" });
  assert.ok(f.ok, JSON.stringify(f));
  const folder = f.value as { id: string; name: string; teamId: string };
  assert.deepEqual(keys(folder), [
    "color",
    "createdAt",
    "id",
    "name",
    "parentId",
    "teamId",
  ]);
  assert.deepEqual([folder.name, folder.teamId], ["Reports", TEAM_A]);
  const organize = await call("folders.organize", {
    id: folder.id,
    name: "Reports 2",
    color: null,
  });
  assert.deepEqual(organize, { ok: true, value: null });
  const [row] = await db
    .select()
    .from(folders)
    .where(eq(folders.id, folder.id));
  assert.deepEqual([row.name, row.color], ["Reports 2", null]);

  const p = await call("projects.create", { name: "Shop" });
  assert.ok(p.ok, JSON.stringify(p));
  const project = p.value as {
    id: string;
    environments: { id: string; isDefault: boolean }[];
  };
  assert.deepEqual(keys(project), [
    "color",
    "createdAt",
    "environments",
    "id",
    "name",
    "slug",
    "teamId",
  ]);
  assert.equal(project.environments.length, 3);
  assert.deepEqual(keys(project.environments[0]), [
    "gitBranch",
    "id",
    "isDefault",
    "kind",
    "name",
    "projectId",
    "slug",
  ]);
  assert.ok(
    (await call("projects.organize", { id: project.id, name: "Shop 2" })).ok,
  );

  const e = await call("environments.manage", {
    op: "create",
    projectId: project.id,
    name: "QA",
  });
  assert.ok(e.ok, JSON.stringify(e));
  const env = e.value as { id: string; kind: string; isDefault: boolean };
  assert.deepEqual([env.kind, env.isDefault], ["custom", false]);
  const update = await call("environments.manage", {
    op: "update",
    id: env.id,
    makeDefault: true,
    branch: "qa",
  });
  assert.deepEqual(update, { ok: true, value: null });
  // The default one is Deplo's to keep: its own check answers.
  const refused = await call("environments.manage", {
    op: "delete",
    id: env.id,
  });
  assert.deepEqual([refused.ok, refused.code], [false, "BAD_INPUT"]);
  const old = project.environments.find((x) => x.isDefault)!;
  assert.ok(
    (await call("environments.manage", { op: "delete", id: old.id })).ok,
  );

  assert.ok((await call("projects.delete", { id: project.id })).ok);
  assert.ok((await call("folders.delete", { id: folder.id })).ok);
  assert.equal((await db.select().from(folders)).length, 0);

  // Every write is judged and logged, with its target.
  const allowed = await db
    .select({
      action: extensionDecisions.action,
      capability: extensionDecisions.capability,
      target: extensionDecisions.target,
    })
    .from(extensionDecisions)
    .where(
      and(
        eq(extensionDecisions.action, "folders.delete"),
        eq(extensionDecisions.decision, "allow"),
      ),
    );
  assert.deepEqual(allowed, [
    {
      action: "folders.delete",
      capability: "delete_folders",
      target: folder.id,
    },
  ]);
});

test("activity names the person, through the extension", async () => {
  assert.ok((await call("folders.create", { name: "Audit" })).ok);
  const [a] = await db
    .select({
      actor: activities.actor,
      actorUserId: activities.actorUserId,
      actorExtension: activities.actorExtension,
      teamId: activities.teamId,
    })
    .from(activities)
    .where(eq(activities.messageKey, "folders.created"));
  const [owner] = await db
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, USER_1));
  assert.deepEqual(a, {
    actor: owner.name,
    actorUserId: USER_1,
    actorExtension: "probe",
    teamId: TEAM_A,
  });
});

test("a person without the function's capability is FORBIDDEN, with a decision row", async () => {
  const r = await call(
    "folders.create",
    { name: "Nope" },
    {
      userId: VIEWER,
      fn: "create",
    },
  );
  assert.deepEqual([r.ok, r.code], [false, "FORBIDDEN"]);
  const [row] = await db
    .select({
      decision: extensionDecisions.decision,
      reason: extensionDecisions.reason,
    })
    .from(extensionDecisions)
    .where(eq(extensionDecisions.action, "create"));
  assert.deepEqual(row, {
    decision: "deny",
    reason: "the person lacks the function's permission",
  });
  assert.equal((await db.select().from(folders)).length, 0);
  // The owner holds it: the same function creates.
  assert.ok(
    (await call("folders.create", { name: "Yes" }, { fn: "create" })).ok,
  );
});

test("a folder or project delete takes no deleteApps: an app goes through apps.delete", async () => {
  const f = await call("folders.create", { name: "Holds an app" });
  const id = (f.value as { id: string }).id;
  await db.update(apps).set({ folderId: id }).where(eq(apps.id, APP_A));
  const r = await call("folders.delete", { id, deleteApps: true });
  assert.deepEqual([r.ok, r.code], [false, "BAD_INPUT"]);
  const p = await call("projects.delete", { id: "prc_x", deleteApps: true });
  assert.equal(p.code, "BAD_INPUT");
  assert.equal(
    (await db.select().from(apps).where(eq(apps.id, APP_A))).length,
    1,
  );
});

test("what the person cannot reach is NOT_FOUND, and an input off the MCP shape BAD_INPUT", async () => {
  await db.insert(folders).values({
    id: "fld_b",
    teamId: TEAM_B,
    name: "Theirs",
    ownerUserId: "user_b",
    createdAt: nowIso(),
    updatedAt: nowIso(),
  });
  const r = await call("folders.organize", { id: "fld_b", name: "Mine" });
  assert.deepEqual([r.ok, r.code], [false, "NOT_FOUND"]);
  // A folder is its owner's until shared: a member clicking does not reach the owner's.
  const own = await call("folders.create", { name: "Private" });
  const hidden = await call(
    "folders.organize",
    { id: (own.value as { id: string }).id, name: "Seen" },
    { userId: MEMBER },
  );
  assert.deepEqual([hidden.ok, hidden.code], [false, "NOT_FOUND"]);
  for (const input of [{ id: "fld_b" }, { name: "x", folderId: "fld_b" }])
    assert.equal((await call("folders.organize", input)).code, "BAD_INPUT");
  assert.equal(
    (await call("environments.manage", { op: "rename", id: "x" })).code,
    "BAD_INPUT",
  );
});

test("alone, a write is UNAVAILABLE and its decision row says why", async () => {
  const r = await call(
    "folders.create",
    { teamId: TEAM_A, name: "Cron" },
    "alone",
  );
  assert.deepEqual([r.ok, r.code], [false, "UNAVAILABLE"]);
  assert.equal((await db.select().from(folders)).length, 0);
  const rows = await db
    .select({
      decision: extensionDecisions.decision,
      reason: extensionDecisions.reason,
    })
    .from(extensionDecisions)
    .where(eq(extensionDecisions.action, "folders.create"));
  assert.deepEqual(rows, [
    {
      decision: "deny",
      reason: "writes without a person are not available yet",
    },
  ]);
  // A read alone still runs.
  assert.ok((await call("apps.list", { teamId: TEAM_A }, "alone")).ok);
});
