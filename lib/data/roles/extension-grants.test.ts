import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";
import { and, asc, desc, eq, like } from "drizzle-orm";

import { runWithIdentity } from "../../auth/request-context";
import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb, getDb } from "../../db/client";
import {
  memberships,
  teamRoles,
  teamRoleCapabilities,
  teamRoleScopeProjects,
} from "../../db/schema/control-plane/access-control";
import {
  extensionDecisions,
  extensionInstallations,
} from "../../db/schema/control-plane/extensions";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import { projects } from "../../db/schema/control-plane/projects";
import { packDepx } from "../../extensions/depx-test-helpers";
import { install } from "../../extensions/host/host-test-helpers";
import { judgeClick, openRun } from "../../extensions/judge";
import { UserError } from "../../i18n/user-error";
import { nowIso } from "../../ids";
import { uninstallExtension } from "../extension-packages";
import { seedIdentity, TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { ensureTeamRoles, resetRole } from "./builtin-roles";
import { extensionPermissionGroups } from "./extension-grants";
import { createRole, updateRole } from "./role-editing";
import { listRoles } from "./role-list";

const MEMBER = "user_member";
const VIEWER = "user_viewer";
const DEV = "user_dev";
const T0 = "2026-01-01T00:00:00.000Z";

const INSPECT = "ext.dbg.inspect_app";
const REPORT = "ext.dbg.read_report";
const RUN = "ext.dbg.run_suite";

const dbg = (over: Record<string, unknown> = {}) =>
  packDepx({
    slug: "dbg",
    name: "Dbg",
    permissions: [],
    user_permissions: [
      {
        name: INSPECT,
        label: "Inspect one app",
        reach: "resource",
        defaults: { owner: true, member: true, viewer: true },
      },
      {
        name: REPORT,
        label: "Read the report",
        reach: "team",
        defaults: { owner: true, member: true, viewer: false },
      },
      {
        name: RUN,
        label: "Run the suite",
        reach: "instance",
        defaults: { owner: true, member: false, viewer: false },
      },
    ],
    actions: {
      "dbg.inspect": INSPECT,
      "dbg.report": REPORT,
      "dbg.run": RUN,
      "dbg.ping": "view",
    },
    ...over,
  });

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
  process.env.DEPLO_DATA_DIR = mkdtempSync(join(tmpdir(), "deplo-grants-"));
  await truncateAll(pg);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: MEMBER, teamId: TEAM_A, role: "member", isInstanceAdmin: false },
      { id: VIEWER, teamId: TEAM_A, role: "viewer", isInstanceAdmin: false },
      { id: DEV, teamId: TEAM_A, role: "member", isInstanceAdmin: false },
      { id: "user_b", teamId: TEAM_B, role: "owner", isInstanceAdmin: false },
    ],
  });
  await db.insert(instanceSettings).values({
    id: "default",
    experimentalFeaturesEnabled: true,
    updatedAt: nowIso(),
  });
  // Team A has opened its roles once; team B never has, so its built-in roles do not exist yet.
  await ensureTeamRoles(getDb(), TEAM_A);
});

const asOwner = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

async function granted(teamId: string): Promise<Record<string, string[]>> {
  const rows = await db
    .select({
      key: teamRoles.builtinKey,
      name: teamRoleCapabilities.capability,
    })
    .from(teamRoleCapabilities)
    .innerJoin(teamRoles, eq(teamRoles.id, teamRoleCapabilities.roleId))
    .where(
      and(
        eq(teamRoles.teamId, teamId),
        like(teamRoleCapabilities.capability, "ext.%"),
      ),
    )
    .orderBy(asc(teamRoleCapabilities.capability));
  const out: Record<string, string[]> = {};
  for (const r of rows) (out[r.key ?? "custom"] ??= []).push(r.name);
  return out;
}

/** Clicks a function as a person of team A: null when filter 3 lets it through, else its reason. */
async function click(userId: string, fn: string): Promise<string | null> {
  const [row] = await db
    .select({ id: extensionInstallations.id })
    .from(extensionInstallations)
    .where(eq(extensionInstallations.slug, "dbg"))
    .orderBy(desc(extensionInstallations.installedAt));
  const run = await openRun({
    installationId: row.id,
    trigger: "ui",
    teamId: TEAM_A,
    mainAction: fn,
    userId,
  });
  await judgeClick(run).catch(() => {});
  const [d] = await db
    .select()
    .from(extensionDecisions)
    .where(eq(extensionDecisions.runId, run.id));
  return d.reason;
}

async function customRole(scopedTo?: string): Promise<string> {
  const role = await asOwner(() =>
    createRole({ name: "Dev", capabilities: ["view"] }),
  );
  if (scopedTo) {
    await db.insert(projects).values({
      id: scopedTo,
      teamId: TEAM_A,
      name: "Site",
      slug: "site",
      createdAt: T0,
      updatedAt: T0,
    });
    await db
      .update(teamRoles)
      .set({ scoped: true })
      .where(eq(teamRoles.id, role.id));
    await db
      .insert(teamRoleScopeProjects)
      .values({ roleId: role.id, projectId: scopedTo });
  }
  await db
    .update(memberships)
    .set({ roleId: role.id })
    .where(eq(memberships.userId, DEV));
  return role.id;
}

test("an install gives every built-in role its defaults, instance reach aside", async () => {
  await install(dbg());
  assert.deepEqual(await granted(TEAM_A), {
    member: [INSPECT, REPORT],
    owner: [INSPECT, REPORT],
    viewer: [INSPECT],
  });
  // A team whose roles are made after the install gets the same, lazily.
  await ensureTeamRoles(getDb(), TEAM_B);
  assert.deepEqual(await granted(TEAM_B), await granted(TEAM_A));
});

test("a role the team creates starts without, even if the request names some it may not give", async () => {
  await install(dbg());
  const id = await customRole();
  assert.deepEqual(await granted(TEAM_A).then((g) => g.custom), undefined);
  const [dev] = (await asOwner(() => listRoles())).filter((r) => r.id === id);
  assert.deepEqual(dev.extensionPermissions, []);
  await assert.rejects(
    asOwner(() =>
      createRole({
        name: "Ops",
        capabilities: ["view"],
        extensionPermissions: [RUN],
      }),
    ),
    (e) => e instanceof UserError && e.key === "members.roles.extensionGone",
  );
});

test("filter 3 passes an ext permission the person's role holds, by reach", async () => {
  await install(dbg());
  assert.equal(await click(USER_1, "dbg.report"), null);
  assert.equal(await click(MEMBER, "dbg.inspect"), null);
  assert.equal(
    await click(VIEWER, "dbg.report"),
    "the person lacks the function's permission",
  );
  assert.equal(await click(VIEWER, "dbg.inspect"), null);
  assert.equal(await click(VIEWER, "dbg.ping"), null);
  // Instance reach has no store yet: refused to everyone, the owner included.
  assert.equal(
    await click(USER_1, "dbg.run"),
    "instance function permissions wait for instance permissions",
  );
});

test("a limited role holds team and resource permissions only team-wide for now", async () => {
  await install(dbg());
  const id = await customRole();
  await asOwner(() =>
    updateRole({ id, name: "Dev", extensionPermissions: [INSPECT, REPORT] }),
  );
  assert.equal(await click(DEV, "dbg.report"), null);
  assert.equal(await click(DEV, "dbg.inspect"), null);

  await db
    .update(memberships)
    .set({ roleId: null })
    .where(eq(memberships.userId, DEV));
  await db.delete(teamRoles).where(eq(teamRoles.id, id));
  const scoped = await customRole("prc_site");
  await asOwner(() =>
    updateRole({
      id: scoped,
      name: "Dev",
      extensionPermissions: [INSPECT, REPORT],
    }),
  );
  for (const fn of ["dbg.report", "dbg.inspect"])
    assert.equal(
      await click(DEV, fn),
      "the person's role reaches only part of the team",
    );
});

test("a foreign or undeclared ext permission is refused even when a role holds it", async () => {
  const id = await install(dbg());
  const [row] = await db
    .select({ manifest: extensionInstallations.manifest })
    .from(extensionInstallations)
    .where(eq(extensionInstallations.id, id));
  const m = row.manifest as { actions: Record<string, string> };
  await db
    .update(extensionInstallations)
    .set({
      manifest: {
        ...m,
        actions: {
          ...m.actions,
          "dbg.foreign": "ext.other.read",
          "dbg.ghost": "ext.dbg.ghost",
        },
      },
    })
    .where(eq(extensionInstallations.id, id));
  const [owner] = await db
    .select({ id: teamRoles.id })
    .from(teamRoles)
    .where(
      and(eq(teamRoles.teamId, TEAM_A), eq(teamRoles.builtinKey, "owner")),
    );
  await db.insert(teamRoleCapabilities).values([
    { roleId: owner.id, capability: "ext.other.read" },
    { roleId: owner.id, capability: "ext.dbg.ghost" },
  ]);
  assert.equal(
    await click(USER_1, "dbg.foreign"),
    "the function's permission belongs to another extension",
  );
  assert.equal(
    await click(USER_1, "dbg.ghost"),
    "the function's permission is not declared",
  );
});

test("an edit keeps function permissions apart from capabilities, bounded by the actor", async () => {
  await install(dbg());
  const id = await customRole();
  await asOwner(() =>
    updateRole({ id, name: "Dev", extensionPermissions: [REPORT] }),
  );
  // Saving capabilities alone leaves the function permissions as they were, and the reverse.
  await asOwner(() =>
    updateRole({ id, name: "Dev", capabilities: ["view", "deploy_apps"] }),
  );
  const dev = (await asOwner(() => listRoles())).find((r) => r.id === id)!;
  assert.deepEqual(dev.extensionPermissions, [REPORT]);
  assert.deepEqual(dev.capabilities, ["view", "deploy_apps"]);

  // A viewer given manage_roles may hand out what their role holds, never more.
  const [viewerRole] = await db
    .select({ id: teamRoles.id })
    .from(teamRoles)
    .where(
      and(eq(teamRoles.teamId, TEAM_A), eq(teamRoles.builtinKey, "viewer")),
    );
  await asOwner(() =>
    updateRole({
      id: viewerRole.id,
      name: "Viewer",
      capabilities: ["view", "manage_roles"],
    }),
  );
  const asViewer = <T>(fn: () => Promise<T>) =>
    runWithIdentity({ userId: VIEWER, teamId: TEAM_A }, fn);
  await asViewer(() =>
    updateRole({ id, name: "Dev", extensionPermissions: [REPORT, INSPECT] }),
  );
  await assert.rejects(
    asViewer(() =>
      createRole({
        name: "Ops",
        capabilities: ["view"],
        extensionPermissions: [REPORT],
      }),
    ),
    (e) => e instanceof UserError && e.key === "members.roles.beyondYours",
  );
});

test("a reset restores the manifest's defaults with Deplo's", async () => {
  await install(dbg());
  const [member] = await db
    .select({ id: teamRoles.id })
    .from(teamRoles)
    .where(
      and(eq(teamRoles.teamId, TEAM_A), eq(teamRoles.builtinKey, "member")),
    );
  await asOwner(() =>
    updateRole({ id: member.id, name: "Member", extensionPermissions: [] }),
  );
  assert.equal(
    await click(MEMBER, "dbg.report"),
    "the person lacks the function's permission",
  );
  await asOwner(() => resetRole(member.id));
  assert.equal(await click(MEMBER, "dbg.report"), null);
});

test("uninstall takes the grants out; a reinstall starts again from the defaults", async () => {
  const first = await install(dbg());
  const id = await customRole();
  await asOwner(() =>
    updateRole({ id, name: "Dev", extensionPermissions: [REPORT] }),
  );
  const [member] = await db
    .select({ id: teamRoles.id })
    .from(teamRoles)
    .where(
      and(eq(teamRoles.teamId, TEAM_A), eq(teamRoles.builtinKey, "member")),
    );
  await asOwner(() =>
    updateRole({ id: member.id, name: "Member", extensionPermissions: [] }),
  );
  await asOwner(() => uninstallExtension(first));
  assert.deepEqual(await granted(TEAM_A), {});
  assert.deepEqual(await asOwner(() => extensionPermissionGroups()), []);
  // The removed installation is no longer judged at all.
  assert.equal(
    await click(USER_1, "dbg.report"),
    "the installation is not active",
  );

  await install(dbg());
  assert.deepEqual(await granted(TEAM_A), {
    member: [INSPECT, REPORT],
    owner: [INSPECT, REPORT],
    viewer: [INSPECT],
  });
  assert.equal(
    await click(DEV, "dbg.report"),
    "the person lacks the function's permission",
  );
});

test("the roles editor lists one group per active extension, only with experimental features on", async () => {
  const id = await install(
    packDepx(
      {
        slug: "dbg",
        name: "Dbg",
        permissions: [],
        user_permissions: [
          {
            name: INSPECT,
            label: "Inspect one app",
            reach: "resource",
            defaults: { owner: true, member: true, viewer: true },
          },
          {
            name: RUN,
            label: "Run the suite",
            reach: "instance",
            defaults: { owner: true, member: false, viewer: false },
          },
        ],
        actions: { "dbg.inspect": INSPECT, "dbg.run": RUN },
        ui: { entry: "dist/index.mjs", icon: "static/icon.svg" },
      },
      undefined,
      {
        "dist/index.mjs": "export {};\n",
        "static/icon.svg": "<svg xmlns='http://www.w3.org/2000/svg'/>",
      },
    ),
  );
  const groups = await asOwner(() => extensionPermissionGroups());
  assert.deepEqual(groups, [
    {
      slug: "dbg",
      name: "Dbg",
      iconUrl: `/api/extensions/${id}/ui/static/icon.svg`,
      permissions: [
        { name: INSPECT, label: "Inspect one app", reach: "resource" },
      ],
    },
  ]);
  await db.update(instanceSettings).set({ experimentalFeaturesEnabled: false });
  assert.deepEqual(await asOwner(() => extensionPermissionGroups()), []);
});
