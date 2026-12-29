import { test } from "node:test";
import assert from "node:assert/strict";

import { and, asc, eq, like } from "drizzle-orm";
import { runWithIdentity } from "../../auth/request-context";
import { getDb } from "../../db/client";
import {
  teamRoles,
  teamRoleCapabilities,
} from "../../db/schema/control-plane/access-control";
import { extensionInstallations } from "../../db/schema/control-plane/extensions";
import { users } from "../../db/schema/control-plane/identity";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import { projects } from "../../db/schema/control-plane/projects";
import { packDepx } from "../../extensions/depx-test-helpers";
import { install } from "../../extensions/host/host-test-helpers";
import { UserError } from "../../i18n/user-error";
import { uninstallExtension } from "../extensions/packages";
import { updateMember } from "../members/assignment";
import { TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { ensureTeamRoles, resetRole } from "./builtin-roles";
import { extensionPermissionGroups } from "./extension-grants";
import { createRole, updateRole } from "./role-editing";
import { listRoles } from "./role-list";
import {
  DEV,
  INSPECT,
  MEMBER,
  REPORT,
  RUN,
  VIEWER,
  asOwner,
  click,
  db,
  dbg,
  extensionGrantsFixture,
  held,
} from "./extension-grants-test-helpers";

extensionGrantsFixture();

const T0 = "2026-01-01T00:00:00.000Z";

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

async function customRole(): Promise<string> {
  const role = await asOwner(() =>
    createRole({ name: "Dev", capabilities: ["view"] }),
  );
  await asOwner(() => updateMember({ userId: DEV, roleId: role.id }));
  return role.id;
}

test("an install gives every built-in role and its holders their defaults, instance reach aside", async () => {
  await install(dbg());
  assert.deepEqual(await granted(TEAM_A), {
    member: [INSPECT, REPORT],
    owner: [INSPECT, REPORT],
    viewer: [INSPECT],
  });
  assert.deepEqual(await held(USER_1), [INSPECT, REPORT]);
  assert.deepEqual(await held(MEMBER), [INSPECT, REPORT]);
  assert.deepEqual(await held(VIEWER), [INSPECT]);
  // A team whose roles are made after the install gets the same, lazily, and its members adopt them.
  assert.deepEqual(await held("user_b"), []);
  await ensureTeamRoles(getDb(), TEAM_B);
  assert.deepEqual(await granted(TEAM_B), await granted(TEAM_A));
  assert.deepEqual(await held("user_b"), [INSPECT, REPORT]);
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
  // Instance reach is in no role: the instance admin uses it, an owner who is not one does not.
  assert.equal(await click(USER_1, "dbg.run"), null);
  await db
    .update(users)
    .set({ isInstanceAdmin: false })
    .where(eq(users.id, USER_1));
  assert.equal(
    await click(USER_1, "dbg.run"),
    "the person lacks the function's permission",
  );
  assert.equal(
    await click(MEMBER, "dbg.run"),
    "the person lacks the function's permission",
  );
});

test("a limited role keeps resource permissions, and one naming no resource still needs the whole team", async () => {
  await install(dbg());
  const id = await customRole();
  await asOwner(() =>
    updateRole({ id, name: "Dev", extensionPermissions: [INSPECT, REPORT] }),
  );
  assert.deepEqual(await held(DEV), [INSPECT, REPORT]);
  assert.equal(await click(DEV, "dbg.report"), null);
  assert.equal(await click(DEV, "dbg.inspect"), null);

  // Limiting the role re-writes its holder: team reach goes, like a capability outside the project-scoped set.
  await db.insert(projects).values({
    id: "prc_site",
    teamId: TEAM_A,
    name: "Site",
    slug: "site",
    createdAt: T0,
    updatedAt: T0,
  });
  await asOwner(() =>
    updateRole({
      id,
      name: "Dev",
      scope: {
        projectIds: ["prc_site"],
        environmentIds: [],
        folderIds: [],
        appIds: [],
      },
    }),
  );
  assert.deepEqual(await held(DEV), [INSPECT]);
  assert.equal(
    await click(DEV, "dbg.report"),
    "the person lacks the function's permission",
  );
  // "dbg.inspect" names no input field, so its resource permission keeps asking for the whole team.
  assert.equal(
    await click(DEV, "dbg.inspect"),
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
  assert.deepEqual(await asOwner(() => extensionPermissionGroups("en")), []);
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

test("the roles editor lists one group per active extension, only with beta features on", async () => {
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
  const groups = await asOwner(() => extensionPermissionGroups("en"));
  assert.deepEqual(groups, [
    {
      slug: "dbg",
      name: "Dbg",
      iconUrl: `/api/extensions/${id}/ui/1.0.0/static/icon.svg`,
      permissions: [
        { name: INSPECT, label: "Inspect one app", reach: "resource" },
        // Listed, so the editor can say why nobody is given it.
        { name: RUN, label: "Run the suite", reach: "instance" },
      ],
    },
  ]);
  await db.update(instanceSettings).set({ extensionsEnabled: false });
  assert.deepEqual(await asOwner(() => extensionPermissionGroups("en")), []);
});
