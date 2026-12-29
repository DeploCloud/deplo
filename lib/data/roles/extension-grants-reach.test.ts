import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";
import type { Manifest } from "@deplocloud/sdk/manifest";
import { and, asc, eq, like } from "drizzle-orm";

import { createAccountWithTeams } from "../../auth/create-account";
import { runWithIdentity } from "../../auth/request-context";
import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb, getDb } from "../../db/client";
import { membershipCapabilities } from "../../db/schema/control-plane/access-control";
import { extensionInstallations } from "../../db/schema/control-plane/extensions";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import { projects } from "../../db/schema/control-plane/projects";
import { packDepx } from "../../extensions/depx-test-helpers";
import { install } from "../../extensions/host/host-test-helpers";
import { UserError } from "../../i18n/user-error";
import { nowIso } from "../../ids";
import type { Capability } from "../../types/identity";
import { memberExtensionGrants } from "../../membership";
import { capabilitiesForRole } from "../../membership-shared";
import { uninstallExtension } from "../extensions/packages";
import { seedIdentity, TEAM_A, USER_1 } from "../identity-test-helpers";
import { updateMember } from "../members/assignment";
import { setMemberAccess } from "../users/access";
import { ensureTeamRoles, resetRole } from "./builtin-roles";
import { updateExtensionGrants } from "./extension-grants";
import { createRole, updateRole } from "./role-editing";

const DEV = "user_dev";
const LEAD = "user_lead";
const SUMMARY = "ext.dbg.read_summary";
const INSPECT = "ext.dbg.inspect_app";
const REPORT = "ext.dbg.read_report";

const permissions = (reportReach: "team" | "resource") => [
  {
    name: INSPECT,
    label: "Inspect one app",
    reach: "resource",
    defaults: { owner: true, member: false, viewer: false },
  },
  {
    name: REPORT,
    label: "Read the report",
    reach: reportReach,
    defaults: { owner: true, member: false, viewer: false },
  },
  {
    name: SUMMARY,
    label: "Read the summary",
    reach: "team",
    defaults: { owner: true, member: true, viewer: false },
  },
];

const ONE_PROJECT = {
  projectIds: ["prc_site"],
  environmentIds: [],
  folderIds: [],
  appIds: [],
};

let db: TestDb;
let pg: PGlite;
let installed: string;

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
      { id: LEAD, teamId: TEAM_A, role: "member", isInstanceAdmin: false },
    ],
  });
  await db.insert(instanceSettings).values({
    id: "default",
    extensionsEnabled: true,
    canaryReleases: true,
    devMode: true,
    updatedAt: nowIso(),
  });
  await db.insert(projects).values({
    id: "prc_site",
    teamId: TEAM_A,
    name: "Site",
    slug: "site",
    createdAt: nowIso(),
    updatedAt: nowIso(),
  });
  await ensureTeamRoles(getDb(), TEAM_A);
  installed = await install(
    packDepx({
      slug: "dbg",
      name: "Dbg",
      permissions: [],
      user_permissions: permissions("team"),
      actions: { "dbg.inspect": INSPECT, "dbg.report": REPORT },
    }),
  );
});

const as = <T>(userId: string, fn: () => Promise<T>) =>
  runWithIdentity({ userId, teamId: TEAM_A }, fn);

const held = async (userId: string) =>
  (
    await db
      .select({ name: membershipCapabilities.capability })
      .from(membershipCapabilities)
      .where(
        and(
          eq(membershipCapabilities.membershipId, `mem_${userId}`),
          like(membershipCapabilities.capability, "ext.%"),
        ),
      )
      .orderBy(asc(membershipCapabilities.capability))
  ).map((r) => r.name);

/** DEV holds a role limited to one project, with `ticked`. */
async function limitedRole(ticked: string[]): Promise<string> {
  const { id } = await as(USER_1, () =>
    createRole({
      name: "Dev",
      capabilities: ["view"],
      extensionPermissions: ticked,
      scope: ONE_PROJECT,
    }),
  );
  await as(USER_1, () => updateMember({ userId: DEV, roleId: id }));
  return id;
}

test("lifting a role's limit gives its holders no function permission the actor lacks", async () => {
  const id = await limitedRole([INSPECT, REPORT]);
  const lead = await as(USER_1, () =>
    createRole({
      name: "Lead",
      capabilities: ["view", "manage_roles"],
      extensionPermissions: [INSPECT],
    }),
  );
  await as(USER_1, () => updateMember({ userId: LEAD, roleId: lead.id }));
  await assert.rejects(
    as(LEAD, () => updateRole({ id, name: "Dev", scope: null })),
    (e) =>
      e instanceof UserError &&
      e.key === "members.roles.beyondYours" &&
      e.message.includes("Read the report"),
  );
  assert.deepEqual(await held(DEV), [INSPECT]);

  // Unticked in the same save, nothing of it is handed out; whoever holds it lifts the limit as it is.
  await as(LEAD, () =>
    updateRole({
      id,
      name: "Dev",
      scope: null,
      extensionPermissions: [INSPECT],
    }),
  );
  assert.deepEqual(await held(DEV), [INSPECT]);
});

test("resetting a limited role gives its holders no function permission the actor lacks", async () => {
  const roles = await ensureTeamRoles(getDb(), TEAM_A);
  const member = roles.get("member")!;
  const all = capabilitiesForRole("member");
  const lead = await as(USER_1, () =>
    createRole({ name: "Lead", capabilities: [...all, "manage_roles"] }),
  );
  await as(USER_1, () => updateMember({ userId: LEAD, roleId: lead.id }));
  await as(USER_1, () =>
    updateRole({ id: member, name: "Member", scope: ONE_PROJECT }),
  );
  assert.deepEqual(await held(DEV), []);
  await assert.rejects(
    as(LEAD, () => resetRole(member)),
    (e) => e instanceof UserError && e.key === "members.roles.beyondYours",
  );
  assert.deepEqual(await held(DEV), []);
  await as(USER_1, () => resetRole(member));
  assert.deepEqual(await held(DEV), [SUMMARY]);
});

test("an update that turns a team permission into a resource one reaches the limited roles holding it", async () => {
  await limitedRole([REPORT]);
  assert.deepEqual(await held(DEV), []);
  const manifest = (reach: "team" | "resource") =>
    ({
      slug: "dbg",
      user_permissions: permissions(reach),
    }) as unknown as Manifest;
  await getDb().transaction(async (tx) => {
    await tx
      .update(extensionInstallations)
      .set({ manifest: manifest("resource") })
      .where(eq(extensionInstallations.id, installed));
    await updateExtensionGrants(tx, manifest("team"), manifest("resource"));
  });
  assert.deepEqual(await held(DEV), [REPORT]);
});

test("an uninstall that cannot take the permissions back removes nothing", async () => {
  await pg.exec(`
    create function test_refuse() returns trigger language plpgsql as
      $$ begin raise exception 'refused by the test'; end $$;
    create trigger test_refuse before delete on team_role_capabilities
      for each row when (old.capability like 'ext.%') execute function test_refuse();
  `);
  try {
    await assert.rejects(as(USER_1, () => uninstallExtension(installed)));
  } finally {
    await pg.exec(`
      drop trigger test_refuse on team_role_capabilities;
      drop function test_refuse();
    `);
  }
  const [row] = await db
    .select({ status: extensionInstallations.status })
    .from(extensionInstallations)
    .where(eq(extensionInstallations.id, installed));
  assert.equal(row.status, "active");
  assert.deepEqual(await held(USER_1), [INSPECT, REPORT, SUMMARY]);
});

test("a member given another role holds that role's function permissions, never the old one's", async () => {
  const roles = await ensureTeamRoles(getDb(), TEAM_A);
  const viewer = roles.get("viewer")!;
  assert.deepEqual(await held(DEV), [SUMMARY]);
  // Capabilities by hand on another role, function permissions left out.
  await as(USER_1, () =>
    setMemberAccess({
      userId: DEV,
      roleId: viewer,
      granular: false,
      capabilities: ["view", "deploy_apps"],
    }),
  );
  assert.deepEqual(await held(DEV), []);
  // The same role again leaves their own set as it is.
  const save = (extensionPermissions?: string[]) =>
    as(USER_1, () =>
      setMemberAccess({
        userId: DEV,
        roleId: viewer,
        granular: false,
        capabilities: ["view", "deploy_apps"],
        extensionPermissions,
      }),
    );
  await save([SUMMARY]);
  await save();
  assert.deepEqual(await held(DEV), [SUMMARY]);
});

test("a hand-picked set of another rank takes that rank's function permissions, bounded by the actor", async () => {
  const set = (rank: "member" | "viewer", by = USER_1) =>
    as(by, () =>
      updateMember({
        userId: DEV,
        role: rank,
        capabilities: ["view", "view_logs"],
      }),
    );
  await set("member");
  assert.deepEqual(await held(DEV), [SUMMARY]);
  await set("viewer");
  assert.deepEqual(await held(DEV), []);
  await set("member");
  assert.deepEqual(await held(DEV), [SUMMARY]);

  await set("viewer");
  const lead = await as(USER_1, () =>
    createRole({
      name: "Lead",
      capabilities: ["view", "view_logs", "manage_members"],
    }),
  );
  await as(USER_1, () => updateMember({ userId: LEAD, roleId: lead.id }));
  await set("member", LEAD);
  assert.deepEqual(await held(DEV), []);
});

test("whoever joins by invite holds their role's function permissions at once", async () => {
  const { user } = await createAccountWithTeams(
    {
      username: "newcomer",
      name: "New",
      email: "new@example.com",
      password: "Correct-horse-9-battery",
    },
    [
      {
        teamId: TEAM_A,
        role: "member",
        capabilities: capabilitiesForRole("member"),
      },
    ],
  );
  assert.deepEqual(await memberExtensionGrants(user.id, TEAM_A), [SUMMARY]);
});

const MEMBERS = "ext.tips.read_tips";
const installTips = () =>
  install(
    packDepx({
      slug: "tips",
      name: "Tips",
      permissions: [],
      user_permissions: [
        {
          name: MEMBERS,
          label: "Read the tips",
          reach: "team",
          defaults: { owner: false, member: true, viewer: false },
        },
      ],
      actions: { "tips.read": MEMBERS },
    }),
  );

test("the Owner restores and unlimits a role holding what the manifest keeps from owners", async () => {
  await installTips();
  const member = (await ensureTeamRoles(getDb(), TEAM_A)).get("member")!;
  const edit = (over: Partial<Parameters<typeof updateRole>[0]>) =>
    as(USER_1, () => updateRole({ id: member, name: "Member", ...over }));
  const both = [SUMMARY, MEMBERS];

  await edit({ extensionPermissions: [] });
  assert.deepEqual(await held(DEV), []);
  await as(USER_1, () => resetRole(member));
  assert.deepEqual(await held(DEV), both);

  await edit({ scope: ONE_PROJECT });
  assert.deepEqual(await held(DEV), []);
  await edit({ scope: null });
  assert.deepEqual(await held(DEV), both);
  await edit({ scope: ONE_PROJECT });
  await as(USER_1, () => resetRole(member));
  assert.deepEqual(await held(DEV), both);

  // Only what the role has or the manifest gives it: the Owner still adds nothing they lack.
  await edit({ extensionPermissions: [] });
  await assert.rejects(
    edit({ extensionPermissions: [MEMBERS] }),
    (e) => e instanceof UserError && e.key === "members.roles.beyondYours",
  );
});

test("the Owner gives a role holding what the manifest keeps from owners, as it stands", async () => {
  await installTips();
  const roles = await ensureTeamRoles(getDb(), TEAM_A);
  const [member, viewer] = [roles.get("member")!, roles.get("viewer")!];
  const both = [SUMMARY, MEMBERS];
  const back = async (give: () => Promise<unknown>) => {
    await as(USER_1, () => updateMember({ userId: DEV, roleId: viewer }));
    assert.deepEqual(await held(DEV), []);
    await as(USER_1, give);
    assert.deepEqual(await held(DEV), both);
  };
  const access = { userId: DEV, roleId: member, granular: false };
  const capabilities: Capability[] = ["view", "view_logs"];
  await back(() => updateMember({ userId: DEV, roleId: member }));
  await back(() => updateMember({ userId: DEV, role: "member" }));
  await back(() => updateMember({ userId: DEV, role: "member", capabilities }));
  await back(() => setMemberAccess(access));
  await back(() => setMemberAccess({ ...access, capabilities }));
  await back(() =>
    setMemberAccess({ ...access, capabilities, extensionPermissions: both }),
  );

  // Nobody else, and nothing the role does not give.
  const lead = await as(USER_1, () =>
    createRole({
      name: "Lead",
      capabilities: [...capabilitiesForRole("member"), "manage_members"],
      extensionPermissions: [SUMMARY],
    }),
  );
  await as(USER_1, () => updateMember({ userId: LEAD, roleId: lead.id }));
  await assert.rejects(
    as(LEAD, () => updateMember({ userId: DEV, roleId: member })),
    (e) => e instanceof UserError && e.key === "members.roleBeyondYours",
  );
  await assert.rejects(
    as(USER_1, () =>
      setMemberAccess({
        userId: LEAD,
        roleId: viewer,
        granular: false,
        extensionPermissions: [MEMBERS],
      }),
    ),
    (e) => e instanceof UserError && e.key === "teams.access.beyondYours",
  );
});
