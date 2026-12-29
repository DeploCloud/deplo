import { test } from "node:test";
import assert from "node:assert/strict";

import { and, eq, like } from "drizzle-orm";
import { runWithIdentity } from "../../auth/request-context";
import { getDb } from "../../db/client";
import {
  membershipCapabilities,
  memberships,
  teamRoles,
  teamRoleCapabilities,
} from "../../db/schema/control-plane/access-control";
import { extensionInstallations } from "../../db/schema/control-plane/extensions";
import { packDepx } from "../../extensions/depx-test-helpers";
import { install } from "../../extensions/host/host-test-helpers";
import { runWithLocale } from "../../i18n/request-locale";
import { UserError } from "../../i18n/user-error";
import { uninstallExtension } from "../extensions/packages";
import { addExistingMember, updateMember } from "../members/assignment";
import { transferTeamOwnership } from "../teams/ownership";
import { addUserToTeam } from "../users/team-membership";
import { setMemberAccess, setUserTeamAccess } from "../users/access";
import { memberExtensionGrants as memberGrants } from "../../membership";
import { CAPABILITY_PRESETS } from "../../membership-shared";
import { TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { ensureTeamRoles } from "./builtin-roles";
import { backfillExtensionGrants } from "./extension-grants";
import { createRole, updateRole } from "./role-editing";
import {
  DBG_PERMISSIONS,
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
  pg,
} from "./extension-grants-test-helpers";

extensionGrantsFixture();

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
