import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";
import type { Manifest } from "@deplocloud/sdk/manifest";
import { and, asc, desc, eq, like } from "drizzle-orm";

import { runWithIdentity } from "../../auth/request-context";
import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb, getDb } from "../../db/client";
import {
  membershipCapabilities,
  memberships,
  teamRoles,
  teamRoleCapabilities,
} from "../../db/schema/control-plane/access-control";
import {
  extensionDecisions,
  extensionInstallations,
  extensionUserGrants,
} from "../../db/schema/control-plane/extensions";
import { users } from "../../db/schema/control-plane/identity";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import { projects } from "../../db/schema/control-plane/projects";
import { packDepx } from "../../extensions/depx-test-helpers";
import { install } from "../../extensions/host/host-test-helpers";
import { judgeClick } from "../../extensions/judge";
import { runWithLocale } from "../../i18n/request-locale";
import { UserError } from "../../i18n/user-error";
import { nowIso } from "../../ids";
import {
  configuresExtensions,
  listConfigurableExtensions,
  listExtensions,
  setExtensionSettings,
  uninstallExtension,
} from "../extension-packages";
import { addExistingMember, updateMember } from "../members/assignment";
import { transferTeamOwnership } from "../team-ownership";
import {
  addUserToTeam,
  setMemberAccess,
  setUserTeamAccess,
} from "../user-access";
import { memberExtensionGrants as memberGrants } from "../../membership";
import { CAPABILITY_PRESETS } from "../../membership-shared";
import { seedIdentity, TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { ensureTeamRoles, resetRole } from "./builtin-roles";
import {
  backfillExtensionGrants,
  extensionPermissionGroups,
  instancePermissionGroups,
  updateExtensionGrants,
} from "./extension-grants";
import { updateUserAdmin } from "../members/instance-users";
import { createRole, updateRole } from "./role-editing";
import { listRoles } from "./role-list";
import { openRun } from "../../extensions/judge/run";

const MEMBER = "user_member";
const VIEWER = "user_viewer";
const DEV = "user_dev";
const T0 = "2026-01-01T00:00:00.000Z";

const INSPECT = "ext.dbg.inspect_app";
const REPORT = "ext.dbg.read_report";
const RUN = "ext.dbg.run_suite";

const DBG_PERMISSIONS = [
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
] as const;

const dbgManifest = (over: Record<string, unknown> = {}) =>
  ({
    slug: "dbg",
    user_permissions: DBG_PERMISSIONS.map((u) => ({ ...u })),
    ...over,
  }) as unknown as Manifest;

const dbg = (over: Record<string, unknown> = {}) =>
  packDepx({
    slug: "dbg",
    name: "Dbg",
    permissions: [],
    user_permissions: DBG_PERMISSIONS.map((u) => ({ ...u })),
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
    extensionsEnabled: true,
    canaryReleases: true,
    devMode: true,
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

async function customRole(): Promise<string> {
  const role = await asOwner(() =>
    createRole({ name: "Dev", capabilities: ["view"] }),
  );
  await asOwner(() => updateMember({ userId: DEV, roleId: role.id }));
  return role.id;
}

/** The function permissions written on a member's own row: what every check reads. */
async function held(userId: string): Promise<string[]> {
  const rows = await db
    .select({ name: membershipCapabilities.capability })
    .from(membershipCapabilities)
    .where(
      and(
        eq(membershipCapabilities.membershipId, `mem_${userId}`),
        like(membershipCapabilities.capability, "ext.%"),
      ),
    )
    .orderBy(asc(membershipCapabilities.capability));
  return rows.map((r) => r.name);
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

const instanceGrants = async () =>
  (await db.select().from(extensionUserGrants))
    .map((g) => `${g.userId} ${g.permission}`)
    .sort();
const userAdmin = (userId: string, extensionGrants?: string[]) =>
  asOwner(() =>
    updateUserAdmin({
      userId,
      isInstanceAdmin: false,
      suspended: false,
      canExposePorts: false,
      canMountHostVolumes: false,
      extensionGrants,
    }),
  );

test("an instance admin gives an instance permission to one person, for every team", async () => {
  await install(dbg());
  await userAdmin(MEMBER, [RUN]);
  assert.equal(await click(MEMBER, "dbg.run"), null);
  assert.equal(
    await click(VIEWER, "dbg.run"),
    "the person lacks the function's permission",
  );
  // Left out, the grants stay; an empty list takes them away.
  await userAdmin(MEMBER);
  assert.deepEqual(await instanceGrants(), [`${MEMBER} ${RUN}`]);
  await userAdmin(MEMBER, []);
  assert.deepEqual(await instanceGrants(), []);
});

test("only an installed extension's instance permission can be given", async () => {
  await install(dbg());
  for (const name of [REPORT, "ext.gone.run"])
    await assert.rejects(
      userAdmin(MEMBER, [name]),
      (e) => e instanceof UserError && e.key === "members.roles.extensionGone",
    );
  assert.deepEqual(await instanceGrants(), []);
});

test("the person page lists only instance permissions", async () => {
  await install(dbg());
  const groups = await asOwner(() => instancePermissionGroups("en"));
  assert.deepEqual(
    groups.map((g) => g.permissions.map((p) => p.name)),
    [[RUN]],
  );
});

const SETTINGS = "ext.dbg.settings.write";
const withSettings = {
  settings: {
    url: { type: "string", label: "Address" },
    key: { type: "secret", label: "Key" },
  },
  user_permissions: undefined,
  actions: undefined,
  webhooks: [{ id: "in", label: "Incoming" }],
};

test("an instance admin lets one person change an extension's settings, and nothing else of it", async () => {
  const id = await install(dbg(withSettings));
  await install(dbg({ slug: "other", name: "Other", ...withSettings }));
  const groups = await asOwner(() => instancePermissionGroups("en"));
  assert.deepEqual(
    groups.map((g) => g.permissions.map((p) => [p.name, p.label])),
    [
      [[SETTINGS, "Change its settings"]],
      [["ext.other.settings.write", "Change its settings"]],
    ],
  );
  assert.deepEqual(await asOwner(() => extensionPermissionGroups("en")), []);

  const as = <T>(user: string, fn: () => Promise<T>, token?: object) =>
    runWithIdentity({ userId: user, teamId: TEAM_A, token } as never, fn);
  const change = (user: string, token?: object, of = id) =>
    as(
      user,
      () => setExtensionSettings(of, [{ name: "key", value: "s3cret" }]),
      token,
    );
  const gone = (e: unknown) =>
    e instanceof UserError && e.key === "instance.extensions.notFound";
  await assert.rejects(change(MEMBER), gone);
  assert.equal(await as(MEMBER, configuresExtensions), false);
  assert.equal(await asOwner(configuresExtensions), true);

  await userAdmin(MEMBER, [SETTINGS]);
  const after = await change(MEMBER);
  assert.deepEqual(
    [after.settings.find((s) => s.name === "key"), after.webhooks],
    [
      {
        name: "key",
        type: "secret",
        label: "Key",
        required: false,
        destination: false,
        set: true,
        value: null,
        allowPrivate: false,
      },
      [],
    ],
  );
  assert.deepEqual(
    (await as(MEMBER, listConfigurableExtensions)).map((e) => e.slug),
    ["dbg"],
  );
  assert.equal(await as(MEMBER, configuresExtensions), true);

  // Another extension, another person, their own API token and the admin's list stay closed.
  const [other] = (await asOwner(listExtensions)).filter(
    (e) => e.slug === "other",
  );
  await assert.rejects(change(MEMBER, undefined, other.id), gone);
  await assert.rejects(change(VIEWER), gone);
  await assert.rejects(
    change(MEMBER, { instanceAdmin: false, capabilities: [] }),
    gone,
  );
  await assert.rejects(as(MEMBER, listExtensions));
  await assert.rejects(as(MEMBER, () => uninstallExtension(id)));

  await userAdmin(MEMBER, []);
  await assert.rejects(change(MEMBER), gone);
});

test("the settings permission leaves with the settings, or with the extension", async () => {
  const id = await install(dbg(withSettings));
  await userAdmin(MEMBER, [SETTINGS]);
  const update = (over: Record<string, unknown>) =>
    getDb().transaction((tx) =>
      updateExtensionGrants(tx, dbgManifest(withSettings), dbgManifest(over)),
    );
  await update(withSettings);
  assert.deepEqual(await instanceGrants(), [`${MEMBER} ${SETTINGS}`]);
  await update({});
  assert.deepEqual(await instanceGrants(), []);
  await userAdmin(MEMBER, [SETTINGS]);
  await asOwner(() => uninstallExtension(id));
  assert.deepEqual(await instanceGrants(), []);
});

test("uninstalling takes instance permissions away; an update that drops one does too", async () => {
  const id = await install(dbg());
  await userAdmin(MEMBER, [RUN]);
  await getDb().transaction((tx) =>
    updateExtensionGrants(
      tx,
      dbgManifest(),
      dbgManifest({
        user_permissions: dbgManifest().user_permissions!.map((u) =>
          u.name === RUN ? { ...u, reach: "team" } : u,
        ),
      }),
    ),
  );
  assert.deepEqual(await instanceGrants(), []);
  await userAdmin(MEMBER, [RUN]);
  await asOwner(() => uninstallExtension(id));
  assert.deepEqual(await instanceGrants(), []);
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

const builtinRole = async (key: string) =>
  (
    await db
      .select({ id: teamRoles.id })
      .from(teamRoles)
      .where(and(eq(teamRoles.teamId, TEAM_A), eq(teamRoles.builtinKey, key)))
  )[0].id;

test("the Judge reads the member's own set, never their role", async () => {
  await install(dbg());
  // A role row changed behind Deplo's back reaches nobody until a role edit re-writes its holders.
  await db
    .delete(teamRoleCapabilities)
    .where(
      and(
        eq(teamRoleCapabilities.roleId, await builtinRole("member")),
        eq(teamRoleCapabilities.capability, REPORT),
      ),
    );
  assert.equal(await click(MEMBER, "dbg.report"), null);
  await db
    .delete(membershipCapabilities)
    .where(
      and(
        eq(membershipCapabilities.membershipId, `mem_${MEMBER}`),
        eq(membershipCapabilities.capability, REPORT),
      ),
    );
  assert.equal(
    await click(MEMBER, "dbg.report"),
    "the person lacks the function's permission",
  );
});

test("every way a member gets a role writes its function permissions on them", async () => {
  await install(dbg());
  const viewer = await builtinRole("viewer");
  const member = await builtinRole("member");
  // The member editor, the role picker, and the instance admin's access editor.
  await asOwner(() =>
    setMemberAccess({ userId: MEMBER, roleId: viewer, granular: false }),
  );
  assert.deepEqual(await held(MEMBER), [INSPECT]);
  await asOwner(() => updateMember({ userId: MEMBER, roleId: member }));
  assert.deepEqual(await held(MEMBER), [INSPECT, REPORT]);
  await asOwner(() =>
    setUserTeamAccess({
      userId: MEMBER,
      teamId: TEAM_A,
      roleId: viewer,
      granular: false,
    }),
  );
  assert.deepEqual(await held(MEMBER), [INSPECT]);
  // Joining a team, and being handed it.
  await asOwner(() =>
    addUserToTeam({ userId: "user_b", teamId: TEAM_A, roleId: member }),
  );
  assert.deepEqual((await memberGrants("user_b", TEAM_A)).sort(), [
    INSPECT,
    REPORT,
  ]);
  await asOwner(() =>
    transferTeamOwnership({ userId: VIEWER, password: "password1" }),
  );
  assert.deepEqual(await held(VIEWER), [INSPECT, REPORT]);
  // Uninstalling takes them off the members too.
  const [row] = await db
    .select({ id: extensionInstallations.id })
    .from(extensionInstallations);
  await asOwner(() => uninstallExtension(row.id));
  for (const u of [USER_1, MEMBER, VIEWER]) assert.deepEqual(await held(u), []);
});

test("a refused function permission is named by its label, in the reader's language", async () => {
  const id = await install(
    packDepx(
      {
        slug: "dbg",
        name: "Dbg",
        permissions: [],
        user_permissions: DBG_PERMISSIONS.map((u) => ({ ...u })),
        actions: { "dbg.inspect": INSPECT },
      },
      undefined,
      {
        "locales/en.json": "{}",
        "locales/it.json": JSON.stringify({
          [`permissions.${INSPECT}`]: "Ispeziona un'app",
        }),
      },
    ),
  );
  const [member, viewer] = [
    await builtinRole("member"),
    await builtinRole("viewer"),
  ];
  await asOwner(() =>
    updateRole({
      id: member,
      name: "Member",
      capabilities: [
        ...CAPABILITY_PRESETS.member,
        "manage_members",
        "manage_roles",
      ],
      extensionPermissions: [],
    }),
  );
  const refusal = (fn: () => Promise<unknown>) =>
    runWithLocale("it", () =>
      runWithIdentity({ userId: DEV, teamId: TEAM_A }, fn),
    ).then(
      () => assert.fail("it should be refused"),
      (e: UserError) => e,
    );
  const give = (permissions?: string[]) => () =>
    setMemberAccess({
      userId: MEMBER,
      roleId: permissions ? member : viewer,
      granular: false,
      extensionPermissions: permissions,
    });
  const role = () =>
    createRole({
      name: "Ops",
      capabilities: ["view"],
      extensionPermissions: [INSPECT],
    });
  // The viewer role gives it.
  for (const fn of [give([INSPECT]), give(), role]) {
    const e = await refusal(fn);
    assert.match(e.localized, /Ispeziona un'app/);
    assert.match(e.message, /Inspect one app/);
  }
  // Gone with its files, it keeps the name its manifest gave.
  await asOwner(() => uninstallExtension(id));
  const gone = await refusal(role);
  assert.equal(gone.key, "members.roles.extensionGone");
  assert.match(gone.localized, /Inspect one app/);
});

test("a Custom member holds their own function permissions, bounded by the actor and their reach", async () => {
  await install(dbg());
  const viewer = await builtinRole("viewer");
  await asOwner(() =>
    setMemberAccess({
      userId: MEMBER,
      roleId: viewer,
      granular: false,
      extensionPermissions: [REPORT],
    }),
  );
  assert.deepEqual(await held(MEMBER), [REPORT]);
  const [m] = await db
    .select({ custom: memberships.customCapabilities })
    .from(memberships)
    .where(eq(memberships.userId, MEMBER));
  assert.equal(m.custom, true);
  assert.equal(await click(MEMBER, "dbg.report"), null);
  assert.equal(
    await click(MEMBER, "dbg.inspect"),
    "the person lacks the function's permission",
  );
  // Editing the role they are based on leaves their own set alone.
  await asOwner(() =>
    updateRole({
      id: viewer,
      name: "Viewer",
      extensionPermissions: [INSPECT, REPORT],
    }),
  );
  assert.deepEqual(await held(MEMBER), [REPORT]);
  assert.deepEqual(await held(VIEWER), [INSPECT, REPORT]);

  // Only what the actor holds: a member given manage_members cannot hand out what they lack.
  const memberRole = await builtinRole("member");
  await asOwner(() =>
    updateRole({
      id: memberRole,
      name: "Member",
      capabilities: [...CAPABILITY_PRESETS.member, "manage_members"],
      extensionPermissions: [],
    }),
  );
  await assert.rejects(
    runWithIdentity({ userId: DEV, teamId: TEAM_A }, () =>
      setMemberAccess({
        userId: MEMBER,
        roleId: viewer,
        granular: false,
        extensionPermissions: [INSPECT],
      }),
    ),
    (e) => e instanceof UserError && e.key === "teams.access.beyondYours",
  );
  await assert.rejects(
    asOwner(() =>
      setMemberAccess({
        userId: VIEWER,
        roleId: viewer,
        granular: false,
        extensionPermissions: [RUN],
      }),
    ),
    (e) => e instanceof UserError && e.key === "members.roles.extensionGone",
  );
  // Limited to a few places, a Custom set keeps only resource reach.
  await asOwner(() =>
    setMemberAccess({
      userId: VIEWER,
      roleId: viewer,
      granular: true,
      grants: [],
      extensionPermissions: [INSPECT, REPORT],
    }),
  );
  assert.deepEqual(await held(VIEWER), [INSPECT]);
});

test("saving the same role with no function permissions named leaves a member's own as they are", async () => {
  await install(dbg());
  const viewer = await builtinRole("viewer");
  const save = (extensionPermissions?: string[]) =>
    asOwner(() =>
      setMemberAccess({
        userId: MEMBER,
        roleId: viewer,
        granular: false,
        extensionPermissions,
      }),
    );
  // The role gives INSPECT: taken from this member alone, it must not come back on its own.
  await save([]);
  await save();
  assert.deepEqual(await held(MEMBER), []);
  await save([INSPECT, REPORT]);
  await save();
  assert.deepEqual(await held(MEMBER), [INSPECT, REPORT]);
});

test("assigning a role is bounded like a capability: none that gives function permissions the actor lacks", async () => {
  await install(dbg());
  const viewer = await builtinRole("viewer");
  const memberRole = await builtinRole("member");
  await asOwner(() =>
    updateRole({
      id: memberRole,
      name: "Member",
      capabilities: [...CAPABILITY_PRESETS.member, "manage_members"],
      extensionPermissions: [],
    }),
  );
  const asDev = <T>(fn: () => Promise<T>) =>
    runWithIdentity({ userId: DEV, teamId: TEAM_A }, fn);
  // The viewer role gives INSPECT, which DEV does not hold.
  await assert.rejects(
    asDev(() => updateMember({ userId: MEMBER, roleId: viewer })),
    (e) => e instanceof UserError && e.key === "members.roleBeyondYours",
  );
  await assert.rejects(
    asDev(() =>
      setMemberAccess({ userId: MEMBER, roleId: viewer, granular: false }),
    ),
    (e) => e instanceof UserError && e.key === "teams.access.beyondYours",
  );
  assert.deepEqual(await held(MEMBER), []);
  await asOwner(() =>
    updateRole({ id: viewer, name: "Viewer", extensionPermissions: [] }),
  );
  await asDev(() => updateMember({ userId: MEMBER, roleId: viewer }));
  await asDev(() =>
    setMemberAccess({ userId: MEMBER, roleId: memberRole, granular: false }),
  );
});

test("the boot backfill writes the rows role holders miss, once, and leaves own sets alone", async () => {
  await install(dbg());
  const viewer = await builtinRole("viewer");
  await asOwner(() =>
    setMemberAccess({
      userId: DEV,
      roleId: viewer,
      granular: false,
      extensionPermissions: [],
    }),
  );
  // An install made before members held their function permissions.
  await db
    .delete(membershipCapabilities)
    .where(like(membershipCapabilities.capability, "ext.%"));
  await backfillExtensionGrants();
  assert.deepEqual(await held(USER_1), [INSPECT, REPORT]);
  assert.deepEqual(await held(MEMBER), [INSPECT, REPORT]);
  assert.deepEqual(await held(VIEWER), [INSPECT]);
  assert.deepEqual(await held(DEV), []);
  const before = await db.select().from(membershipCapabilities);
  await backfillExtensionGrants();
  assert.deepEqual(await db.select().from(membershipCapabilities), before);
});

test("adopting a built-in role writes its function permissions with it, or neither", async () => {
  await install(dbg());
  await pg.exec(`
    create function refuse() returns trigger language plpgsql as $$ begin raise exception 'grants down'; end $$;
    create trigger refuse before insert on membership_capabilities for each row
      when (new.capability like 'ext.%') execute function refuse();`);
  try {
    await assert.rejects(
      ensureTeamRoles(getDb(), TEAM_B),
      /insert into "membership_capabilities"/,
    );
  } finally {
    await pg.exec(
      `drop trigger refuse on membership_capabilities; drop function refuse();`,
    );
  }
  const [b] = await db
    .select({ roleId: memberships.roleId })
    .from(memberships)
    .where(eq(memberships.userId, "user_b"));
  assert.equal(b.roleId, null);
  await ensureTeamRoles(getDb(), TEAM_B);
  assert.deepEqual(await held("user_b"), [INSPECT, REPORT]);
});

test("a hand-picked set that matches a role is bounded by the role's function permissions", async () => {
  await install(dbg());
  const viewer = await builtinRole("viewer");
  const memberRole = await builtinRole("member");
  await asOwner(() =>
    updateRole({
      id: memberRole,
      name: "Member",
      capabilities: [...CAPABILITY_PRESETS.member, "manage_members"],
      extensionPermissions: [],
    }),
  );
  const asDev = <T>(fn: () => Promise<T>) =>
    runWithIdentity({ userId: DEV, teamId: TEAM_A }, fn);
  const viewerSet = {
    role: "viewer" as const,
    capabilities: [...CAPABILITY_PRESETS.viewer],
  };
  // The set matches the Viewer role, which gives INSPECT: DEV does not hold it.
  await assert.rejects(
    asDev(() => updateMember({ userId: MEMBER, ...viewerSet })),
    (e) => e instanceof UserError && e.key === "members.roleBeyondYours",
  );
  await assert.rejects(
    asDev(() => addExistingMember({ userId: "user_b", ...viewerSet })),
    (e) => e instanceof UserError && e.key === "members.roleBeyondYours",
  );
  const [before] = await db
    .select({ roleId: memberships.roleId })
    .from(memberships)
    .where(eq(memberships.userId, MEMBER));
  assert.equal(before.roleId, memberRole);
  await asOwner(() =>
    updateRole({ id: viewer, name: "Viewer", extensionPermissions: [] }),
  );
  await asDev(() => updateMember({ userId: MEMBER, ...viewerSet }));
  const [m] = await db
    .select({ roleId: memberships.roleId })
    .from(memberships)
    .where(eq(memberships.userId, MEMBER));
  assert.equal(m.roleId, viewer);
});
