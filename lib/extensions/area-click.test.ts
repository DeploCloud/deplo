import { eq } from "drizzle-orm";
import assert from "node:assert/strict";
import { test } from "node:test";
import { currentIdentity } from "../auth/request-context";
import { TEAM_B } from "../data/identity-test-helpers";
import { grantInstance } from "../data/instance-actions/instance-test-helpers";
import {
  extensionInstallations,
  extensionUserGrants,
} from "../db/schema/control-plane/extensions";
import { users } from "../db/schema/control-plane/identity";
import {
  click,
  db,
  forbidden,
  HOME,
  lastReason,
  NO_2FA,
  NO_GRANT,
  NOT_SIGNED,
  PLAIN,
  seed,
  STAFF,
  suspend,
  twoFactor,
  setUpInstanceExtension,
} from "./instance-click-test-helpers";
import { execute, judge, judgeClick } from "./judge";
import { ExtensionRefused } from "./judge/refusal";
import { openRun } from "./judge/run";

setUpInstanceExtension();

// Not the profile's: an admin uploaded it, and STAFF holds its one instance permission.
async function seedUptime(permissions = ["apps.deploy"]): Promise<void> {
  await db.insert(extensionInstallations).values({
    id: "ext_uptime",
    slug: "uptime",
    version: "1.0.0",
    manifest: {
      slug: "uptime",
      permissions,
      user_permissions: [
        { name: "ext.uptime.staff", label: "Staff", reach: "instance" },
      ],
      actions: { staff: "ext.uptime.staff", member: "view" },
    },
    installedAt: "2026-01-01T00:00:00.000Z",
  });
  await grantInstance(db, STAFF, "ext.uptime.staff");
}
const areaClick = (userId = STAFF, fn = "staff") =>
  openRun({
    installationId: "ext_uptime",
    trigger: "ui",
    teamId: null,
    mainAction: fn,
    userId,
  });

test("another extension's instance function still needs membership for a team action", async () => {
  await seedUptime();
  const run = await click(STAFF, {
    installationId: "ext_uptime",
    teamId: HOME,
  });
  const d = await judge(run, { action: "apps.deploy", teamId: HOME });
  assert.equal(
    execute(d, () => currentIdentity()?.userId),
    STAFF,
    "the person stays on the request",
  );
  await assert.rejects(
    judge(run, { action: "apps.deploy", teamId: TEAM_B }),
    forbidden,
  );
  assert.equal(await lastReason(), "the person is not a member of the team");
});

test("another extension's click with no team asks for the grant, the second factor and the account", async () => {
  await seedUptime(["storage.read"]);
  const note = { action: "storage.select", teamId: null };
  const run = await areaClick();
  await judgeClick(run);
  const d = await judge(run, note);
  assert.deepEqual([d.userId, d.clicker, d.teamId], [STAFF, null, null]);

  const refused = async (reason: string, userId = STAFF) => {
    await assert.rejects(judgeClick(await areaClick(userId)), forbidden);
    assert.equal(await lastReason(), reason);
  };
  await refused(NO_GRANT, PLAIN);
  // The run already open stops too: every call asks again.
  const account = async (set: Partial<typeof users.$inferInsert>) =>
    db.update(users).set(set).where(eq(users.id, STAFF));
  const stops: [Partial<typeof users.$inferInsert>, string][] = [
    [{ twoFactorEnabled: false }, NO_2FA],
    [{ suspended: true }, "the person's account is not active"],
    [{ mustChangePassword: true }, "the person's account is not active"],
  ];
  for (const [set, reason] of stops) {
    await account(set);
    await refused(reason);
    await assert.rejects(judge(run, note), forbidden);
    assert.equal(await lastReason(), reason);
    await account({
      twoFactorEnabled: true,
      suspended: false,
      mustChangePassword: false,
    });
  }
  await db
    .delete(extensionUserGrants)
    .where(eq(extensionUserGrants.permission, "ext.uptime.staff"));
  await assert.rejects(judge(run, note), forbidden);
  assert.equal(await lastReason(), NO_GRANT);
});

test("in a standard Deplo that click needs no second factor", async () => {
  await seed("standard");
  await seedUptime();
  await twoFactor(STAFF, false);
  await judgeClick(await areaClick());
  assert.equal(await lastReason(), null);
});

test("a click with no team opens no team, no hosting action and no function of the team", async () => {
  await seedUptime(["apps.deploy", "teams.suspend"]);
  const run = await areaClick();
  await judgeClick(run);
  await assert.rejects(
    judge(run, { action: "apps.deploy", teamId: TEAM_B }),
    forbidden,
  );
  assert.equal(await lastReason(), "the person is not a member of the team");
  await assert.rejects(
    judge(run, { action: "apps.deploy", teamId: null }),
    (e) => e instanceof ExtensionRefused,
  );
  for (const teamId of [TEAM_B, null]) {
    await assert.rejects(judge(run, { ...suspend, teamId }), forbidden);
    assert.equal(await lastReason(), NOT_SIGNED);
  }
  await assert.rejects(judgeClick(await areaClick(STAFF, "member")), forbidden);
  assert.equal(await lastReason(), "the function needs a team");
});
