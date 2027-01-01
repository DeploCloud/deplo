import { test, describe } from "node:test";
import assert from "node:assert/strict";

import { eq, isNotNull } from "drizzle-orm";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { pendingTeardowns } from "../../db/schema/control-plane/deployments";
import {
  membershipCapabilities,
  memberships,
} from "../../db/schema/control-plane/access-control";
import { extensionUserGrants } from "../../db/schema/control-plane/extensions";
import {
  teams as teamsTable,
  users as usersTable,
} from "../../db/schema/control-plane/identity";
import { runWithIdentity } from "../../auth/request-context";
import { teamsForUser } from "../../membership";
import { SINGLE_APP_CEILING } from "../../capabilities";
import { capabilitiesForRole } from "../../membership-shared";
import { nowIso } from "../../ids";
import { requireAppCapability } from "../node-access";
import { createApp } from "../apps/create";
import { deleteApp, deleteApps } from "../apps/delete";
import { seedIdentity, TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { seedApp } from "../app-graph-test-helpers";
import { writeTeamCeiling } from "./ceiling";
import { suspendTeam } from "./suspension";
import {
  cancelAppClosure,
  closeApp,
  runDueAppClosures,
} from "./app-suspension";
import { appTransferInfo, transferAppToTeam } from "../apps/team-transfer";
import {
  deleteTeamIfEmpty,
  markTeamDeleteWhenEmpty,
  setTeamDeleteWhenEmpty,
} from "./empty-team";
import { deletingEmptiesTeam } from "../apps/bulk";
import { createFolder, deleteFolder } from "../folders";
import { createProject, deleteProject } from "../projects/lifecycle";
import { listInstanceTeams } from "./list";
import {
  ALSO_B,
  ONLY_HERE,
  STAFF,
  appIds,
  appLifecycleFixture,
  as,
  asHosting,
  db,
  deleted,
  fake,
  instanceActivity,
  later,
  racing,
  refusal,
  sellsPlans,
  staff,
  teamIds,
} from "./app-lifecycle-test-helpers";

appLifecycleFixture();

const people = async () =>
  (await db.select({ id: usersTable.id }).from(usersTable))
    .map((u) => u.id)
    .sort();

describe("a team made for its Apps alone (DEP-279)", () => {
  const alsoBOwnsA = async () => {
    await db
      .update(memberships)
      .set({ role: "owner" })
      .where(eq(memberships.id, "mem_also_b_in_a"));
    await db.insert(membershipCapabilities).values(
      capabilitiesForRole("owner").map((capability) => ({
        membershipId: "mem_also_b_in_a",
        capability,
      })),
    );
  };
  const asked = { deleteEmptyTeam: true };
  const untouched = async () => {
    assert.deepEqual(await teamIds(), [TEAM_A, TEAM_B].sort());
    assert.deepEqual(deleted, [], "no backup went");
    assert.equal(
      await db.$count(appsTable, isNotNull(appsTable.deletingAt)),
      0,
      "no App is on its way out",
    );
  };

  const closeBoth = async () => {
    await markTeamDeleteWhenEmpty(TEAM_A, true);
    await staff(() => closeApp("prj_web"));
    await staff(() => closeApp("prj_other"));
  };

  test("only an instance admin marks it, never the team itself", async () => {
    await assert.rejects(
      as(USER_1, () => setTeamDeleteWhenEmpty(TEAM_A, true)),
    );
    await assert.rejects(
      staff(() => setTeamDeleteWhenEmpty(TEAM_A, true)),
      refusal("teams.hostingOnly"),
    );
    await db
      .update(usersTable)
      .set({ twoFactorEnabled: true })
      .where(eq(usersTable.id, STAFF));
    asHosting();
    await staff(() => setTeamDeleteWhenEmpty(TEAM_A, true));
    const team = (await staff(() => listInstanceTeams())).find(
      (t) => t.id === TEAM_A,
    )!;
    assert.equal(team.deleteWhenEmpty, true);
    await staff(() => setTeamDeleteWhenEmpty(TEAM_A, false));
    assert.deepEqual(await instanceActivity(), [
      "teams.deleteWhenEmptySet",
      "teams.deleteWhenEmptyCleared",
    ]);
  });

  test("closing the last App deletes a delete_when_empty team and its teamless users", async () => {
    await closeBoth();
    asHosting();
    assert.equal(await runDueAppClosures(later(30)), 2);
    assert.deepEqual(await teamIds(), [TEAM_B]);
    assert.ok(!(await people()).includes(USER_1));
    assert.ok(!(await people()).includes(ONLY_HERE));
  });

  test("staff is never deleted with an empty team", async () => {
    await seedIdentity(db, {
      teams: [{ id: "team_scratch", slug: "scratch" }],
      users: [
        { id: "user_admin_here", teamId: TEAM_A, isInstanceAdmin: true },
        { id: "user_granted", teamId: TEAM_A, role: "member" },
      ],
    });
    await db.delete(teamsTable).where(eq(teamsTable.id, "team_scratch"));
    await db.insert(extensionUserGrants).values({
      userId: "user_granted",
      permission: "ext.hosting.customers.read",
      grantedAt: nowIso(),
    });
    await closeBoth();
    asHosting();
    await runDueAppClosures(later(30));
    assert.deepEqual(await teamIds(), [TEAM_B]);
    const left = await people();
    assert.ok(left.includes("user_admin_here"), left.join());
    assert.ok(left.includes("user_granted"), left.join());
  });

  test("a user with another team survives", async () => {
    await closeBoth();
    asHosting();
    await runDueAppClosures(later(30));
    assert.deepEqual(await people(), [ALSO_B, STAFF].sort());
  });

  test("a standard Deplo deletes the emptied team but keeps every account", async () => {
    await closeBoth();
    await runDueAppClosures(later(30));
    assert.deepEqual(await teamIds(), [TEAM_B]);
    assert.deepEqual(await people(), [ALSO_B, ONLY_HERE, STAFF, USER_1].sort());
  });

  test("closes with its last App, so its people see nothing; keeping the App keeps it, suspended", async () => {
    await markTeamDeleteWhenEmpty(TEAM_A, true);
    const visible = async () =>
      (await teamsForUser(USER_1)).map((t) => t.id).includes(TEAM_A);
    await staff(() => closeApp("prj_web"));
    assert.equal(await visible(), true);
    await staff(() => closeApp("prj_other"));
    assert.equal(await visible(), false);
    await staff(() => cancelAppClosure("prj_other"));
    assert.equal(await visible(), true);
    const [team] = await db
      .select({ at: teamsTable.terminateAfter, s: teamsTable.suspendedAt })
      .from(teamsTable)
      .where(eq(teamsTable.id, TEAM_A));
    assert.equal(team.at, null);
    assert.ok(team.s, "reactivating it is staff's call");
  });

  test("keeping the last App leaves a team suspended by hand as it was (operator, 2026-12-25)", async () => {
    await sellsPlans();
    await db.delete(appsTable).where(eq(appsTable.id, "prj_other"));
    await markTeamDeleteWhenEmpty(TEAM_A, true);
    await staff(() =>
      suspendTeam(TEAM_A, "unpaid", "https://pay.example.com/a"),
    );
    const before = async () =>
      (
        await db
          .select({
            s: teamsTable.suspendedAt,
            reason: teamsTable.suspendedReason,
            pay: teamsTable.suspendedPayUrl,
            at: teamsTable.terminateAfter,
          })
          .from(teamsTable)
          .where(eq(teamsTable.id, TEAM_A))
      )[0];
    const suspended = await before();
    await staff(() => closeApp("prj_web"));
    assert.ok((await before()).at, "the team closes with its last App");
    fake.calls.splice(0);
    await staff(() => cancelAppClosure("prj_web"));
    assert.deepEqual(await before(), { ...suspended, at: null });
    assert.deepEqual(fake.calls, [], "nothing restarts");
    await assert.rejects(
      as(USER_1, () => requireAppCapability("prj_web", "deploy_apps")),
      refusal("teams.suspended.readOnly"),
    );
  });

  test("an App created while the empty team goes keeps the team, caught by the row lock", async () => {
    await markTeamDeleteWhenEmpty(TEAM_A, true);
    await db.delete(appsTable).where(eq(appsTable.teamId, TEAM_A));
    const { result, raced } = await racing(
      (target) => seedApp(target, { id: "prj_new", slug: "new" }),
      () => deleteTeamIfEmpty(TEAM_A),
    );
    assert.ok(raced, "the first read let it through");
    assert.equal(result, false);
    assert.deepEqual(await teamIds(), [TEAM_A, TEAM_B].sort());
    assert.deepEqual(await appIds(), ["prj_new"]);
    assert.equal(await db.$count(pendingTeardowns), 0, "nothing torn down");
  });

  test("goes when its last App is transferred out, like a delete", async () => {
    await alsoBOwnsA();
    await markTeamDeleteWhenEmpty(TEAM_A, true);
    asHosting();
    const move = (id: string) =>
      as(ALSO_B, () => transferAppToTeam(id, TEAM_B));
    const deletes = (id: string) =>
      as(ALSO_B, async () => (await appTransferInfo(id)).deletesTeam);

    assert.equal(await deletes("prj_other"), false);
    await move("prj_other");
    assert.deepEqual(await teamIds(), [TEAM_A, TEAM_B].sort());

    assert.equal(await deletes("prj_web"), true);
    await assert.rejects(
      move("prj_web"),
      refusal("teams.delete.lastAppHosting"),
    );
    await untouched();
    await as(ALSO_B, () => transferAppToTeam("prj_web", TEAM_B, [], asked));
    assert.deepEqual(await teamIds(), [TEAM_B]);
    assert.deepEqual((await appIds()).sort(), ["prj_other", "prj_web"]);
    assert.deepEqual(await people(), [ALSO_B, STAFF].sort());
  });

  test("a team not marked stays when its last App is transferred out", async () => {
    await db.delete(appsTable).where(eq(appsTable.id, "prj_other"));
    await alsoBOwnsA();
    await as(ALSO_B, () => transferAppToTeam("prj_web", TEAM_B));
    assert.deepEqual(await teamIds(), [TEAM_A, TEAM_B].sort());
  });

  test("two people taking the last two Apps out at once: the second is told, and the team stays", async () => {
    await alsoBOwnsA();
    await markTeamDeleteWhenEmpty(TEAM_A, true);
    const outcomes = await Promise.allSettled([
      as(ALSO_B, () => transferAppToTeam("prj_other", TEAM_B)),
      as(USER_1, () => deleteApp("prj_web")),
    ]);
    const refused = outcomes.filter((o) => o.status === "rejected");
    assert.equal(refused.length, 1);
    assert.equal(refused[0].reason.key, "teams.delete.lastApp");
    assert.deepEqual(await teamIds(), [TEAM_A, TEAM_B].sort());
  });

  test("goes with its last App however it is deleted, once the person said so", async () => {
    await markTeamDeleteWhenEmpty(TEAM_A, true);
    asHosting();
    await as(USER_1, () => deleteApp("prj_other", asked));
    assert.equal((await db.select().from(teamsTable)).length, 2);
    await assert.rejects(
      as(USER_1, () => deleteApp("prj_web")),
      refusal("teams.delete.lastAppHosting"),
    );
    await untouched();
    await as(USER_1, () => deleteApp("prj_web", asked));
    assert.deepEqual(await teamIds(), [TEAM_B]);
    assert.deepEqual(await people(), [ALSO_B, STAFF].sort());
  });

  test("a bulk, folder or project delete of every App asks the same", async () => {
    await markTeamDeleteWhenEmpty(TEAM_A, true);
    const both = ["prj_web", "prj_other"];
    const goes = (scope: Parameters<typeof deletingEmptiesTeam>[0]) =>
      as(USER_1, () => deletingEmptiesTeam(scope));
    assert.equal(await goes({ appIds: ["prj_web"] }), false);
    assert.equal(await goes({ appIds: both }), true);
    await assert.rejects(
      as(USER_1, () => deleteApps(both)),
      refusal("teams.delete.lastApp"),
    );
    await untouched();

    const folder = await as(USER_1, () => createFolder("All"));
    await db.update(appsTable).set({ folderId: folder.id });
    assert.equal(await goes({ folderIds: [folder.id] }), true);
    await assert.rejects(
      as(USER_1, () => deleteFolder(folder.id, { deleteApps: true })),
      refusal("teams.delete.lastApp"),
    );
    await untouched();

    const project = await as(USER_1, () => createProject("All"));
    await db
      .update(appsTable)
      .set({ folderId: null, projectId: project.id })
      .where(eq(appsTable.id, "prj_web"));
    assert.equal(await goes({ projectIds: [project.id] }), false);
    assert.equal(
      await goes({ projectIds: [project.id], folderIds: [folder.id] }),
      true,
    );
    await db.update(appsTable).set({ folderId: null, projectId: project.id });
    await assert.rejects(
      as(USER_1, () => deleteProject(project.id, { deleteApps: true })),
      refusal("teams.delete.lastApp"),
    );
    await untouched();

    await as(USER_1, () => deleteApps(both, asked));
    assert.deepEqual(await teamIds(), [TEAM_B]);
  });

  test("a team not marked is asked nothing", async () => {
    assert.equal(
      await as(USER_1, () =>
        deletingEmptiesTeam({ appIds: ["prj_web", "prj_other"] }),
      ),
      false,
    );
    await as(USER_1, () => deleteApps(["prj_web", "prj_other"]));
    assert.deepEqual(await teamIds(), [TEAM_A, TEAM_B].sort());
  });

  test("closing the last two Apps at once still keeps staff a team", async () => {
    await markTeamDeleteWhenEmpty(TEAM_B, true);
    await seedApp(db, { id: "prj_b", slug: "b", teamId: TEAM_B });
    await seedApp(db, { id: "prj_b2", slug: "b2", teamId: TEAM_B });
    const outcomes = await Promise.allSettled([
      staff(() => closeApp("prj_b")),
      staff(() => closeApp("prj_b2")),
    ]);
    const refused = outcomes.filter((o) => o.status === "rejected");
    assert.equal(refused.length, 1);
    assert.equal(refused[0].reason.key, "teams.closing.onlyTeam");
    assert.deepEqual(
      (await teamsForUser(STAFF)).map((t) => t.id),
      [TEAM_B],
    );
  });
});

test("without create_apps each new App gets its own Environment", async () => {
  await writeTeamCeiling(TEAM_A, SINGLE_APP_CEILING, { actor: "test" });
  const alone = <T>(fn: () => Promise<T>) =>
    runWithIdentity(
      {
        teamId: TEAM_A,
        extension: {
          slug: "hosting",
          installationId: "ext_hosting",
          capability: "create_apps",
          scope: null,
        },
      },
      fn,
    );
  const placed = async (id: string) =>
    (
      await db
        .select({
          projectId: appsTable.projectId,
          environmentId: appsTable.environmentId,
        })
        .from(appsTable)
        .where(eq(appsTable.id, id))
    )[0];
  const one = await alone(() =>
    createApp({ name: "Shop", source: "upload", repo: null }),
  );
  const two = await alone(() =>
    createApp({ name: "Shop", source: "upload", repo: null }),
  );
  const [a, b] = [await placed(one.id), await placed(two.id)];
  assert.ok(a.environmentId && b.environmentId);
  assert.notEqual(a.environmentId, b.environmentId);
  assert.notEqual(a.projectId, b.projectId);

  await writeTeamCeiling(TEAM_A, null, { actor: "test" });
  const free = await alone(() =>
    createApp({ name: "Blog", source: "upload", repo: null }),
  );
  assert.equal((await placed(free.id)).environmentId, null);
});
