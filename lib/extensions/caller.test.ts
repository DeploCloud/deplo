import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { runWithIdentity } from "../auth/request-context";
import { seedApp } from "../data/app-graph-test-helpers";
import { TEAM_A, TEAM_B, USER_1 } from "../data/identity-test-helpers";
import { grantInstance } from "../data/instance-actions/instance-test-helpers";
import { updateMember } from "../data/members/assignment";
import { ensureTeamRoles } from "../data/roles/builtin-roles";
import { createRole } from "../data/roles/role-editing";
import { __setTestDb, __resetTestDb, getDb } from "../db/client";
import { extensionInstallations } from "../db/schema/control-plane/extensions";
import { projects } from "../db/schema/control-plane/projects";
import { users } from "../db/schema/control-plane/identity";
import { makeTestDb, truncateAll, type TestDb } from "../db/test-harness";
import { packDepx } from "./depx-test-helpers";
import {
  APP_A,
  install,
  probeWorker,
  seedInstance,
} from "./host/host-test-helpers";
import { stopHost } from "./host/process";
import { runWorker } from "./worker-run";

const MEMBER = "user_member";
const STAFF = "user_staff";
const READ = "ext.who.read";
const WRITE = "ext.who.write";
const APP = "ext.who.app";
const OPS = "ext.who.ops";
const T0 = "2026-01-01T00:00:00.000Z";

const WORKER = `
const all = (...args) => args;
export const functions = { any: all, one: all, ops: all };
export const schedules = { tick: all };
export const events = { "deployment.succeeded": all };
export const webhooks = { incoming: all };
`;
const setProfile = (profile: "standard" | "hosting") => {
  (globalThis as Record<symbol, unknown>)[
    Symbol.for("deplo.instance-profile")
  ] = profile;
};
const permission = (name: string, reach: string, member: boolean) => ({
  name,
  label: name,
  reach,
  defaults: { owner: true, member, viewer: false },
});

let db: TestDb;
let pg: PGlite;
let who: string;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  stopHost();
  delete (globalThis as Record<symbol, unknown>)[
    Symbol.for("deplo.instance-profile")
  ];
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await truncateAll(pg);
  setProfile("standard");
  await seedInstance(db, [
    { id: MEMBER, teamId: TEAM_A, role: "member", isInstanceAdmin: false },
    { id: STAFF, teamId: TEAM_B, role: "viewer", isInstanceAdmin: false },
  ]);
  await db.update(users).set({ name: "Anna" }).where(eq(users.id, STAFF));
  await db.update(users).set({ name: "Marco" }).where(eq(users.id, MEMBER));
  await ensureTeamRoles(getDb(), TEAM_A);
  who = await install(
    packDepx(
      {
        slug: "who",
        name: "Who",
        permissions: ["cron", "events.subscribe: deployment.succeeded"],
        user_permissions: [
          permission(READ, "team", true),
          permission(WRITE, "team", false),
          permission(APP, "resource", true),
          permission(OPS, "instance", false),
        ],
        actions: {
          any: "view",
          one: { permission: APP, resource: { app: "appId" } },
          ops: OPS,
        },
        schedules: [{ id: "tick", cron: "* * * * *" }],
        webhooks: [{ id: "incoming", label: "Incoming" }],
        worker: probeWorker(5_000),
      },
      WORKER,
    ),
  );
});

const click = async (
  userId: string,
  name = "any",
  input: unknown = null,
  teamId = TEAM_A,
) => {
  const out = await runWorker(
    who,
    { group: "functions", name },
    { trigger: "ui", teamId, userId, input },
  );
  return out.ok ? out.value : out.code;
};
const asOwner = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

test("a function is told who clicked and what they hold, never what the page says", async () => {
  const forged = { userId: USER_1, name: "Root", permissions: [WRITE, OPS] };
  assert.deepEqual(await click(MEMBER, "any", forged), [
    forged,
    { userId: MEMBER, name: "Marco", permissions: [READ, APP] },
  ]);
  const [, owner] = (await click(USER_1)) as [null, { permissions: string[] }];
  assert.deepEqual(owner.permissions, [READ, WRITE, APP, OPS]);
});

test("the permissions are those held at the click", async () => {
  await grantInstance(db, MEMBER, OPS);
  const role = await asOwner(() =>
    createRole({
      name: "Writer",
      capabilities: ["view"],
      extensionPermissions: [WRITE],
    }),
  );
  await asOwner(() => updateMember({ userId: MEMBER, roleId: role.id }));
  assert.deepEqual(await click(MEMBER), [
    null,
    { userId: MEMBER, name: "Marco", permissions: [WRITE, OPS] },
  ]);
});

test("a role on part of the team holds only what covers the resource clicked", async () => {
  await db.insert(projects).values({
    id: "prc_in",
    teamId: TEAM_A,
    name: "In",
    slug: "in",
    createdAt: T0,
    updatedAt: T0,
  });
  await seedApp(db, { id: "app_in", projectId: "prc_in" });
  const role = await asOwner(() =>
    createRole({
      name: "Site dev",
      capabilities: ["view"],
      extensionPermissions: [READ, APP],
      scope: { projectIds: ["prc_in"] },
    }),
  );
  await asOwner(() => updateMember({ userId: MEMBER, roleId: role.id }));
  const held = async (name: string, input: unknown) => {
    const args = await click(MEMBER, name, input);
    return Array.isArray(args) ? args[1].permissions : args;
  };
  assert.deepEqual(await held("one", { appId: "app_in" }), [APP]);
  assert.equal(await held("one", { appId: APP_A }), "FORBIDDEN");
  assert.deepEqual(await held("any", null), []);
});

test("staff of the profile's extension are named without a membership", async () => {
  setProfile("hosting");
  await db.update(users).set({ twoFactorEnabled: true });
  const [row] = await db.select().from(extensionInstallations);
  await db.update(extensionInstallations).set({
    origin: "profile",
    signedBy: "production",
    manifest: { ...(row.manifest as object), profile: "hosting" },
  });
  assert.equal(await click(STAFF, "ops"), "FORBIDDEN");
  await grantInstance(db, STAFF, OPS);
  assert.deepEqual(await click(STAFF, "ops"), [
    null,
    { userId: STAFF, name: "Anna", permissions: [OPS] },
  ]);
});

test("a schedule, an event and a webhook get their input alone", async () => {
  for (const [group, name, trigger] of [
    ["schedules", "tick", "cron"],
    ["events", "deployment.succeeded", "event"],
    ["webhooks", "incoming", "webhook"],
  ] as const) {
    const out = await runWorker(
      who,
      { group, name },
      { trigger, input: { appId: APP_A } },
    );
    assert.deepEqual(out, { ok: true, value: [{ appId: APP_A }] }, group);
  }
});
