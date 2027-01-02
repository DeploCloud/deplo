import { test, describe } from "node:test";
import assert from "node:assert/strict";

import { eq } from "drizzle-orm";
import { membershipCapabilities } from "../../db/schema/control-plane/access-control";
import { runWithIdentity } from "../../auth/request-context";
import {
  hasCapability,
  memberExtensionGrants,
  membershipFor,
  requireCapability,
  teamsWhereUserHolds,
} from "../../membership";
import { capabilitiesForRole } from "../../membership-shared";
import { SINGLE_APP_CEILING } from "../../capabilities";
import { TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { teamBounds, withinBounds } from "./bounds";
import { readTeamCeiling, setTeamCeiling, writeTeamCeiling } from "./ceiling";
import { suspendTeam } from "./suspension";
import { listRoles } from "../roles/role-list";
import { resetRole } from "../roles/builtin-roles";
import { createRole } from "../roles/role-editing";
import { updateMember } from "../members/assignment";
import {
  ALSO_B,
  MEMBER,
  ONLY_HERE,
  as,
  asOrigin,
  db,
  instanceActivity,
  refusal,
  staff,
  teamLifecycleFixture,
} from "./team-lifecycle-test-helpers";

teamLifecycleFixture();

describe("the ceiling (DEP-278)", () => {
  test("binds the owner too, and says why: an admin, or the plan on a Deplo with Origin", async () => {
    await writeTeamCeiling(TEAM_A, SINGLE_APP_CEILING, { actor: "test" });
    await as(USER_1, async () => {
      await assert.rejects(
        requireCapability("create_apps"),
        refusal("access.notAllowed"),
      );
      asOrigin();
      await assert.rejects(
        requireCapability("create_apps"),
        refusal("access.notInPlan"),
      );
      assert.equal(await hasCapability("deploy_apps"), true);
      const m = await membershipFor(USER_1, TEAM_A);
      assert.ok(!m!.capabilities.includes("delete_team"));
      assert.ok(m!.outsidePlan!.includes("create_apps"));
    });
  });

  test("bounds apply to the ceilinged team only", async () => {
    await db.insert(membershipCapabilities).values(
      capabilitiesForRole("owner").map((capability) => ({
        membershipId: "mem_also_b_in_a",
        capability,
      })),
    );
    await writeTeamCeiling(TEAM_A, SINGLE_APP_CEILING, { actor: "test" });
    const inB = await as(ALSO_B, () => membershipFor(ALSO_B, TEAM_B), TEAM_B);
    assert.deepEqual(inB!.capabilities, capabilitiesForRole("owner"));
    assert.equal(inB!.outsidePlan, undefined);
    const inA = await as(ALSO_B, () => membershipFor(ALSO_B, TEAM_A));
    assert.ok(!inA!.capabilities.includes("create_apps"));
    assert.deepEqual(
      [...(await teamsWhereUserHolds(ALSO_B, "create_apps"))],
      [TEAM_B],
    );
    await staff(() => suspendTeam(TEAM_A));
    assert.equal(
      await as(ALSO_B, () => hasCapability("deploy_apps"), TEAM_B),
      true,
    );
  });

  test("a ceiling keeps ext.* grants; a suspension cuts them", async () => {
    await db
      .insert(membershipCapabilities)
      .values({ membershipId: `mem_${MEMBER}`, capability: "ext.foo.run" });
    await writeTeamCeiling(TEAM_A, SINGLE_APP_CEILING, { actor: "test" });
    assert.deepEqual(await memberExtensionGrants(MEMBER, TEAM_A), [
      "ext.foo.run",
    ]);
    assert.deepEqual(
      withinBounds(["ext.foo.run", "create_apps"], await teamBounds(TEAM_A)),
      ["ext.foo.run"],
    );
    await staff(() => suspendTeam(TEAM_A));
    assert.deepEqual(await memberExtensionGrants(MEMBER, TEAM_A), []);
    assert.deepEqual(
      withinBounds(["ext.foo.run"], {
        ceiling: null,
        suspended: true,
        suspendedApps: new Set(),
        closingApps: new Set(),
      }),
      [],
    );
  });

  test("readers that query membership rows themselves see it too", async () => {
    assert.deepEqual(
      [...(await teamsWhereUserHolds(USER_1, "manage_team"))],
      [TEAM_A],
    );
    await writeTeamCeiling(TEAM_A, ["deploy_apps"], { actor: "test" });
    assert.deepEqual(
      [...(await teamsWhereUserHolds(USER_1, "manage_team"))],
      [],
    );
    assert.deepEqual(
      [...(await teamsWhereUserHolds(USER_1, "deploy_apps"))],
      [TEAM_A],
    );
    await writeTeamCeiling(TEAM_A, null, { actor: "test" });
    await staff(() => suspendTeam(TEAM_A));
    assert.deepEqual(
      [...(await teamsWhereUserHolds(USER_1, "deploy_apps"))],
      [],
    );
    assert.deepEqual(
      [...(await teamsWhereUserHolds(USER_1, "view_logs"))],
      [TEAM_A],
    );
  });

  test("a role row outside it is not effective, and lifting it gives the row back", async () => {
    await writeTeamCeiling(TEAM_A, ["deploy_apps"], { actor: "test" });
    const m = await as(MEMBER, () => membershipFor(MEMBER, TEAM_A));
    assert.deepEqual(m!.capabilities, ["view", "deploy_apps"]);
    await writeTeamCeiling(TEAM_A, null, { actor: "test" });
    const back = await as(MEMBER, () => membershipFor(MEMBER, TEAM_A));
    assert.ok(back!.capabilities.includes("create_apps"));
    assert.equal(back!.outsidePlan, undefined);
  });

  test("an owner under it still resets a default role that lists more", async () => {
    await writeTeamCeiling(TEAM_A, SINGLE_APP_CEILING, { actor: "test" });
    await as(USER_1, async () => {
      const member = (await listRoles()).find(
        (r) => r.builtinKey === "member",
      )!;
      await resetRole(member.id);
    });
  });

  test("an owner under it still gives a member a default role that lists more", async () => {
    await writeTeamCeiling(TEAM_A, SINGLE_APP_CEILING, { actor: "test" });
    await as(USER_1, async () => {
      const owner = (await listRoles()).find((r) => r.builtinKey === "owner")!;
      await updateMember({ userId: MEMBER, roleId: owner.id });
    });
    await writeTeamCeiling(TEAM_A, null, { actor: "test" });
    const m = await as(MEMBER, () => membershipFor(MEMBER, TEAM_A));
    assert.deepEqual(m!.capabilities, capabilitiesForRole("owner"));
  });

  test("nobody hands out what it leaves out unless they hold it", async () => {
    await db
      .delete(membershipCapabilities)
      .where(eq(membershipCapabilities.membershipId, `mem_${MEMBER}`));
    await db
      .insert(membershipCapabilities)
      .values(
        (
          ["view", "deploy_apps", "manage_members", "manage_roles"] as const
        ).map((capability) => ({ membershipId: `mem_${MEMBER}`, capability })),
      );
    await writeTeamCeiling(
      TEAM_A,
      ["deploy_apps", "manage_members", "manage_roles"],
      { actor: "test" },
    );
    await as(MEMBER, async () => {
      await assert.rejects(
        createRole({
          name: "Builder",
          capabilities: ["deploy_apps", "create_apps"],
        }),
        refusal("members.roles.beyondYours"),
      );
      const member = (await listRoles()).find(
        (r) => r.builtinKey === "member",
      )!;
      await assert.rejects(
        updateMember({ userId: ONLY_HERE, roleId: member.id }),
        refusal("members.roleBeyondYours"),
      );
    });
  });

  test("an API token cannot go past it either", async () => {
    await writeTeamCeiling(TEAM_A, SINGLE_APP_CEILING, { actor: "test" });
    await runWithIdentity(
      {
        userId: USER_1,
        teamId: TEAM_A,
        token: {
          id: "tok_1",
          capabilities: ["create_apps", "deploy_apps"],
          scope: null,
          instanceAdmin: false,
        },
      },
      async () => {
        assert.equal(await hasCapability("create_apps"), false);
        assert.equal(await hasCapability("deploy_apps"), true);
      },
    );
  });

  test("only an instance admin sets it, the activity says so, view is always in", async () => {
    await assert.rejects(as(USER_1, () => setTeamCeiling(TEAM_A, [])));
    await staff(() => setTeamCeiling(TEAM_A, ["deploy_apps"]));
    assert.deepEqual(await instanceActivity(TEAM_A), ["teams.ceilingSet"]);
    assert.deepEqual(await readTeamCeiling(TEAM_A), ["view", "deploy_apps"]);
    await assert.rejects(
      staff(() => setTeamCeiling(TEAM_A, ["deploy"])),
      refusal("teams.ceiling.unknown"),
    );
  });
});
