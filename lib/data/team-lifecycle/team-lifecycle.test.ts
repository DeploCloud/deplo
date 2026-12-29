import { test, describe, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { and, eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import {
  membershipCapabilities,
  memberships,
} from "../../db/schema/control-plane/access-control";
import { activities } from "../../db/schema/control-plane/activity";
import { pendingTeardowns } from "../../db/schema/control-plane/deployments";
import {
  suspensionRunning,
  teams as teamsTable,
  users as usersTable,
} from "../../db/schema/control-plane/identity";
import { deploMoves } from "../../db/schema/control-plane/deplo-move";
import { runWithIdentity } from "../../auth/request-context";
import {
  hasCapability,
  memberExtensionGrants,
  membershipFor,
  requireCapability,
  teamsForUser,
  teamsWhereUserHolds,
} from "../../membership";
import { capabilitiesForRole } from "../../membership-shared";
import { tokenReach } from "../tokens/reach";
import { SINGLE_APP_CEILING } from "../../capabilities";
import { invalidateFrozen } from "../deplo-move/freeze";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { startDeployment } from "../../deploy/build/deploy-start";
import { holdIfSuspended } from "../../deploy/build/deployment-state";
import {
  __resetQueueForTest,
  __setRunnerForTest,
} from "../../deploy/deploy-queue";
import { deployments as deploymentsTable } from "../../db/schema/control-plane/deployments";
import { relocateAppOffServer } from "../apps/source";
import type { ExtensionBadge } from "../../auth/request-context";
import { purgeTeam } from "../teams/delete";
import { listSchedulableJobs } from "../../crons/runner/targets";
import { nowIso } from "../../ids";
import {
  seedIdentity,
  TEAM_A,
  TEAM_B,
  TRUNCATE_IDENTITY,
  USER_1,
} from "../identity-test-helpers";
import {
  seedApp,
  seedServer,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";
import { seedDatabase, TRUNCATE_BACKUPS } from "../backup-test-helpers";
import { startApp } from "../apps/lifecycle";
import { requireBackupCapability } from "../backups/target-access";
import {
  assertTeamWritable,
  SUSPENDED_READS,
  teamBounds,
  withinBounds,
} from "./bounds";
import {
  activeTeamLifecycle,
  readTeamCeiling,
  setTeamCeiling,
  writeTeamCeiling,
} from "./ceiling";
import {
  applyTeamSuspension,
  reactivateTeam,
  setTeamSuspensionPayUrl,
  suspendTeam,
  teamState,
} from "./suspension";
import {
  cancelTeamClosure,
  closeTeam,
  closureHeld,
  myClosingTeams,
  runDueTeamClosures,
  setTeamClosureGraceDays,
  teamClosureGraceDays,
  writeTeamClosureGraceDays,
} from "./closure";
import { runLifecycleSweep } from "./sweep";
import { withRequestCache } from "../../request-cache";
import {
  listInstanceTeamApps,
  listInstanceTeams,
  readInstanceTeamApps,
  readInstanceTeams,
} from "./list";
import { listRoles } from "../roles/role-list";
import { resetRole } from "../roles/builtin-roles";
import { createRole } from "../roles/role-editing";
import { updateMember } from "../members/assignment";

const STAFF = "user_staff";
const MEMBER = "user_member";
const ONLY_HERE = "user_only_here";
const ALSO_B = "user_also_b";
const DAY = 86_400_000;
const PROFILE = Symbol.for("deplo.instance-profile");
const asHosting = () => {
  (globalThis as Record<symbol, unknown>)[PROFILE] = "hosting";
};

let db: TestDb;
let pg: PGlite;
let calls: string[] = [];

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  __setRunnerForTest(async () => {});
  __setAgentConnectorForTest(
    async () =>
      ({
        stopStack: async (key: string) => {
          calls.push(`stop ${key}`);
          return { ok: true, error: "" };
        },
        startStack: async (key: string) => {
          calls.push(`start ${key}`);
          return { ok: true, error: "" };
        },
        readStack: async () => ({ exists: false, yaml: "" }),
        destroyStack: async () => ({ ok: true, error: "" }),
        listInstances: async () => [],
        reroute: async (r: { name?: string; project?: string }) => {
          calls.push(`reroute ${r.name ?? r.project ?? ""}`);
          return { ok: true, error: "" };
        },
        close() {},
      }) as unknown as AgentConnection,
  );
});
after(async () => {
  __resetQueueForTest();
  __setAgentConnectorForTest();
  __resetTestDb();
  await pg.close();
});
beforeEach(async () => {
  calls = [];
  delete (globalThis as Record<symbol, unknown>)[PROFILE];
  await pg.exec(`${TRUNCATE_BACKUPS}
    ${TRUNCATE_PROJECT_GRAPH}
    truncate table cron_jobs, deplo_moves, team_ceilings, suspension_running, activities restart identity cascade;
    ${TRUNCATE_IDENTITY}`);
  invalidateFrozen();
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
      { id: MEMBER, teamId: TEAM_A, role: "member" },
      { id: ONLY_HERE, teamId: TEAM_A, role: "member" },
      { id: ALSO_B, teamId: TEAM_B, role: "owner", isInstanceAdmin: false },
      { id: STAFF, teamId: TEAM_B, role: "member", isInstanceAdmin: true },
    ],
  });
  await db.insert(memberships).values({
    id: "mem_also_b_in_a",
    userId: ALSO_B,
    teamId: TEAM_A,
    role: "member",
    createdAt: nowIso(),
  });
  await seedServer(db);
  await seedApp(db, { id: "prj_live", slug: "live", status: "active" });
  await seedApp(db, { id: "prj_idle", slug: "idle", status: "idle" });
  await seedDatabase(db, { id: "db_live", name: "pg", status: "running" });
});

const as = <T>(userId: string, fn: () => Promise<T>, teamId = TEAM_A) =>
  runWithIdentity({ userId, teamId }, fn);
const staff = <T>(fn: () => Promise<T>) => as(STAFF, fn, TEAM_B);
// Payment links belong to a hosting Deplo, which asks its staff for a second factor.
const sellsPlans = async () => {
  asHosting();
  await pg.exec(
    `update users set two_factor_enabled = true where id = '${STAFF}'`,
  );
};
const refusal = (key: string) => (e: unknown) =>
  (e as { key?: string }).key === key;
const instanceActivity = async (teamId: string) =>
  (
    await db
      .select({ key: activities.messageKey })
      .from(activities)
      .where(
        and(eq(activities.teamId, teamId), eq(activities.type, "instance")),
      )
  ).map((r) => r.key);

describe("the ceiling (DEP-278)", () => {
  test("binds the owner too, and says why: an admin, or the plan on a hosting Deplo", async () => {
    await writeTeamCeiling(TEAM_A, SINGLE_APP_CEILING, { actor: "test" });
    await as(USER_1, async () => {
      await assert.rejects(
        requireCapability("create_apps"),
        refusal("access.notAllowed"),
      );
      asHosting();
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

describe("suspension (DEP-279)", () => {
  test("the pay link changes while suspended, nothing restarts", async () => {
    await sellsPlans();
    await staff(() => suspendTeam(TEAM_A, null, "https://pay.example/old"));
    calls = [];
    await assert.rejects(
      as(USER_1, () => setTeamSuspensionPayUrl(TEAM_A, null)),
    );
    await assert.rejects(
      staff(() => setTeamSuspensionPayUrl(TEAM_A, "http://pay.example")),
      refusal("teams.suspended.payUrlInvalid"),
    );
    await staff(() =>
      setTeamSuspensionPayUrl(TEAM_A, "https://pay.example/new"),
    );
    assert.equal(
      (await teamState(TEAM_A)).suspendedPayUrl,
      "https://pay.example/new",
    );
    await staff(() => setTeamSuspensionPayUrl(TEAM_A, null));
    assert.equal((await teamState(TEAM_A)).suspendedPayUrl, null);
    assert.deepEqual(calls, []);
    assert.deepEqual((await instanceActivity(TEAM_A)).sort(), [
      "teams.payUrlChanged",
      "teams.payUrlRemoved",
      "teams.suspended",
    ]);
  });

  test("the pay link cannot be set on a team that is not suspended", async () => {
    await sellsPlans();
    await assert.rejects(
      staff(() => setTeamSuspensionPayUrl(TEAM_A, "https://pay.example")),
      refusal("teams.notSuspended"),
    );
  });

  test("stops what runs, remembers it, and leaves the team read-only", async () => {
    const r = await staff(() => suspendTeam(TEAM_A, "unpaid"));
    assert.deepEqual(r.failed, []);
    assert.deepEqual(calls.sort(), ["stop db-pg", "stop live"]);
    const ran = await db
      .select({ kind: suspensionRunning.kind, id: suspensionRunning.id })
      .from(suspensionRunning);
    assert.deepEqual(ran.map((x) => `${x.kind}:${x.id}`).sort(), [
      "app:prj_live",
      "database:db_live",
    ]);
    const [app] = await db
      .select({ status: appsTable.status })
      .from(appsTable)
      .where(eq(appsTable.id, "prj_live"));
    assert.equal(app.status, "idle");
    const [pgRow] = await db
      .select({ status: databasesTable.status })
      .from(databasesTable)
      .where(eq(databasesTable.id, "db_live"));
    assert.equal(pgRow.status, "stopped");
    assert.deepEqual(await instanceActivity(TEAM_A), ["teams.suspended"]);

    await as(USER_1, async () => {
      await assert.rejects(
        requireCapability("deploy_apps"),
        refusal("teams.suspended.readOnly"),
      );
      assert.equal(await hasCapability("view_logs"), true);
      assert.equal(await hasCapability("restore_backups"), true);
    });
    await assert.rejects(
      assertTeamWritable(TEAM_A),
      refusal("teams.suspended.readOnly"),
    );
    await assert.rejects(
      startDeployment("prj_live", { creator: "hook" }),
      refusal("teams.suspended.readOnly"),
    );
    await assertTeamWritable(TEAM_B);
  });

  test("startApp under a suspended team throws the suspension", async () => {
    await staff(() => suspendTeam(TEAM_A));
    await assert.rejects(
      as(USER_1, () => startApp("prj_idle")),
      refusal("teams.suspended.readOnly"),
    );
  });

  test("a member keeps reading and downloading backups while suspended", async () => {
    await staff(() => suspendTeam(TEAM_A));
    await as(USER_1, async () => {
      for (const cap of SUSPENDED_READS)
        assert.equal(await hasCapability(cap), true, cap);
      const appTarget = { targetKind: "app" as const, appId: "prj_live" };
      const dbTarget = { targetKind: "database" as const, appId: null };
      for (const target of [appTarget, dbTarget]) {
        await requireBackupCapability(target, "restore_backups");
        await requireBackupCapability(target, "reveal_secrets");
        await assert.rejects(
          requireBackupCapability(target, "manage_backups"),
          refusal("teams.suspended.readOnly"),
        );
      }
    });
  });

  test("suspend twice keeps the first list", async () => {
    await staff(() => suspendTeam(TEAM_A));
    await db
      .update(appsTable)
      .set({ status: "active" })
      .where(eq(appsTable.id, "prj_idle"));
    calls = [];
    await staff(() => suspendTeam(TEAM_A));
    assert.deepEqual(calls, []);
    const ran = await db
      .select({ kind: suspensionRunning.kind, id: suspensionRunning.id })
      .from(suspensionRunning);
    assert.deepEqual(ran.map((x) => `${x.kind}:${x.id}`).sort(), [
      "app:prj_live",
      "database:db_live",
    ]);
  });

  test("reactivation starts only what was running, then the team is writable", async () => {
    await staff(() => suspendTeam(TEAM_A));
    calls = [];
    const r = await staff(() => reactivateTeam(TEAM_A));
    assert.deepEqual(r.failed, []);
    const status = async (id: string) =>
      (
        await db
          .select({ s: appsTable.status })
          .from(appsTable)
          .where(eq(appsTable.id, id))
      )[0].s;
    assert.equal(await status("prj_live"), "active");
    assert.equal(await status("prj_idle"), "idle");
    assert.ok(!calls.some((c) => c.includes("idle")), calls.join());
    const [pgRow] = await db
      .select({ status: databasesTable.status })
      .from(databasesTable)
      .where(eq(databasesTable.id, "db_live"));
    assert.equal(pgRow.status, "running");
    assert.equal(
      (await db.select().from(suspensionRunning)).length,
      0,
      "the memory is spent",
    );
    assert.deepEqual((await instanceActivity(TEAM_A)).sort(), [
      "teams.reactivated",
      "teams.suspended",
    ]);
    await as(USER_1, () => requireCapability("deploy_apps"));
  });

  test("reactivate restarts only suspension_running", async () => {
    await db
      .update(databasesTable)
      .set({ status: "stopped" })
      .where(eq(databasesTable.id, "db_live"));
    await seedApp(db, { id: "prj_live2", slug: "live2", status: "active" });
    await staff(() => suspendTeam(TEAM_A));
    calls = [];
    await staff(() => reactivateTeam(TEAM_A));
    const rows = await db
      .select({ id: appsTable.id, s: appsTable.status })
      .from(appsTable)
      .where(eq(appsTable.teamId, TEAM_A));
    assert.deepEqual(
      rows.map((x) => `${x.id}:${x.s}`).sort(),
      ["prj_idle:idle", "prj_live2:active", "prj_live:active"].sort(),
    );
    const started = calls.filter((c) => !c.startsWith("stop"));
    assert.equal(started.length, 2, calls.join());
    assert.ok(
      started.some((c) => c.endsWith(" live")),
      calls.join(),
    );
    assert.ok(
      started.some((c) => c.endsWith(" live2")),
      calls.join(),
    );
  });

  test("only an instance admin suspends or reactivates", async () => {
    await assert.rejects(as(USER_1, () => suspendTeam(TEAM_A)));
    await staff(() => suspendTeam(TEAM_A));
    await assert.rejects(as(USER_1, () => reactivateTeam(TEAM_A)));
  });

  test("a suspended team's cron jobs are not scheduled", async () => {
    await db
      .update(appsTable)
      .set({ cronEnabled: true })
      .where(eq(appsTable.id, "prj_live"));
    await pg.exec(`insert into cron_jobs (id, team_id, target_kind, app_id, name, schedule, command, created_at, updated_at)
      values ('cron_1', '${TEAM_A}', 'app', 'prj_live', 'tick', '* * * * *', 'true', now(), now())`);
    assert.equal((await listSchedulableJobs()).length, 1);
    await staff(() => suspendTeam(TEAM_A));
    assert.equal((await listSchedulableJobs()).length, 0);
  });
});

const waitForTeardowns = async () => {
  // The stacks go in the background: wait, or that write lands in the next file's database.
  for (let i = 0; i < 200 && (await db.$count(pendingTeardowns)) > 0; i++)
    await new Promise((r) => setTimeout(r, 25));
  assert.equal(await db.$count(pendingTeardowns), 0, "every stack torn down");
};

describe("closure (DEP-279)", () => {
  test("suspends now, and in a hosting Deplo deletes after the grace period with whoever is left with no team", async () => {
    await staff(() => setTeamClosureGraceDays(3));
    const at = await staff(() => closeTeam(TEAM_A));
    const days = (Date.parse(at) - Date.now()) / DAY;
    assert.ok(days > 2.99 && days <= 3, `closes in ${days} days`);
    const [t] = await db
      .select({ s: teamsTable.suspendedAt })
      .from(teamsTable)
      .where(eq(teamsTable.id, TEAM_A));
    assert.ok(t.s, "closing suspends");
    await assert.rejects(
      staff(() => reactivateTeam(TEAM_A)),
      refusal("teams.closing.cancelFirst"),
    );

    assert.equal(await runDueTeamClosures(new Date()), 0, "not due yet");
    asHosting();
    assert.equal(await runDueTeamClosures(new Date(Date.now() + 4 * DAY)), 1);
    await waitForTeardowns();
    const left = await db.select({ id: teamsTable.id }).from(teamsTable);
    assert.deepEqual(
      left.map((x) => x.id),
      [TEAM_B],
    );
    assert.equal(
      (await db.select().from(appsTable).where(eq(appsTable.teamId, TEAM_A)))
        .length,
      0,
    );
    const people = (await db.select({ id: usersTable.id }).from(usersTable))
      .map((u) => u.id)
      .sort();
    assert.deepEqual(people, [ALSO_B, STAFF].sort(), "the team-less are gone");
  });

  test("a standard Deplo deletes the closed team but keeps every account", async () => {
    await staff(() => closeTeam(TEAM_A));
    assert.equal(await runDueTeamClosures(new Date(Date.now() + 8 * DAY)), 1);
    await waitForTeardowns();
    assert.deepEqual(
      (await db.select({ id: teamsTable.id }).from(teamsTable)).map(
        (x) => x.id,
      ),
      [TEAM_B],
    );
    const people = (await db.select({ id: usersTable.id }).from(usersTable))
      .map((u) => u.id)
      .sort();
    assert.deepEqual(people, [ALSO_B, MEMBER, ONLY_HERE, STAFF, USER_1].sort());
  });

  test("a purge for a due closure keeps a team whose closure was cancelled meanwhile", async () => {
    await staff(() => closeTeam(TEAM_A));
    // A cancel from another process: no lock of this one is held.
    await db
      .update(teamsTable)
      .set({ terminateAfter: null })
      .where(eq(teamsTable.id, TEAM_A));
    assert.equal(
      await purgeTeam(TEAM_A, new Date(Date.now() + 30 * DAY)),
      false,
    );
    assert.equal((await db.select().from(teamsTable)).length, 2);
    assert.equal(await db.$count(pendingTeardowns), 0, "nothing torn down");
  });

  test("a cancel landing after the first read is caught by the row lock", async () => {
    await staff(() => closeTeam(TEAM_A));
    let cancelled = false;
    // The cancel lands just before the delete's transaction: past the first read, before the locked one.
    const racing = new Proxy(db, {
      get(target, key, receiver) {
        if (key !== "transaction") return Reflect.get(target, key, receiver);
        return async (...args: Parameters<TestDb["transaction"]>) => {
          if (!cancelled) {
            cancelled = true;
            await target
              .update(teamsTable)
              .set({ terminateAfter: null })
              .where(eq(teamsTable.id, TEAM_A));
          }
          return target.transaction(...args);
        };
      },
    });
    __setTestDb(racing);
    try {
      assert.equal(
        await purgeTeam(TEAM_A, new Date(Date.now() + 30 * DAY)),
        false,
      );
    } finally {
      __setTestDb(db);
    }
    assert.ok(cancelled, "the first read let it through");
    assert.equal((await db.select().from(teamsTable)).length, 2);
    assert.equal(await db.$count(pendingTeardowns), 0, "nothing torn down");
  });

  test("changing the grace period is in the activity", async () => {
    await staff(() => setTeamClosureGraceDays(3));
    const [row] = await db
      .select({ key: activities.messageKey, teamId: activities.teamId })
      .from(activities)
      .where(eq(activities.type, "instance"));
    assert.deepEqual(row, { key: "teams.graceDaysSet", teamId: null });
  });

  test("the sweep purges a team past terminate_after", async () => {
    await staff(() => closeTeam(TEAM_A));
    await runLifecycleSweep(new Date(Date.now() + 6 * DAY));
    assert.equal((await db.select().from(teamsTable)).length, 2, "in grace");
    await runLifecycleSweep(new Date(Date.now() + 8 * DAY));
    await waitForTeardowns();
    const left = await db.select({ id: teamsTable.id }).from(teamsTable);
    assert.deepEqual(
      left.map((x) => x.id),
      [TEAM_B],
    );
  });

  test("hides the team from its members like one they are not in, until it is cancelled", async () => {
    const ids = async (userId: string) =>
      (await teamsForUser(userId)).map((t) => t.id);
    await staff(() => closeTeam(TEAM_A));
    assert.deepEqual(await ids(MEMBER), []);
    assert.deepEqual(await ids(ALSO_B), [TEAM_B]);
    assert.equal(await membershipFor(USER_1, TEAM_A), null);
    assert.equal(
      (await teamsWhereUserHolds(USER_1, "view")).has(TEAM_A),
      false,
    );
    assert.deepEqual(await tokenReach(USER_1), [], "the bearer API too");
    await assert.rejects(as(MEMBER, () => requireCapability("view")));
    assert.deepEqual(
      (await as(MEMBER, () => myClosingTeams())).map((t) => t.id),
      [TEAM_A],
    );
    const row = (await staff(() => listInstanceTeams())).find(
      (r) => r.id === TEAM_A,
    );
    assert.ok(row?.closesAt, "staff still see and manage it");

    await staff(() => cancelTeamClosure(TEAM_A));
    assert.deepEqual(await ids(MEMBER), [TEAM_A]);
    assert.deepEqual(await as(MEMBER, () => myClosingTeams()), []);
    assert.equal(await as(USER_1, () => hasCapability("view")), true);
    assert.equal(
      await as(USER_1, () => hasCapability("deploy_apps")),
      false,
      "back as suspended",
    );
  });

  test("cancelTeamClosure inside grace restores the team", async () => {
    await staff(() => closeTeam(TEAM_A));
    await staff(() => cancelTeamClosure(TEAM_A));
    const [t] = await db
      .select({ at: teamsTable.terminateAfter })
      .from(teamsTable)
      .where(eq(teamsTable.id, TEAM_A));
    assert.equal(t.at, null);
    assert.deepEqual(
      (await teamsForUser(MEMBER)).map((x) => x.id),
      [TEAM_A],
    );
    assert.deepEqual((await instanceActivity(TEAM_A)).sort(), [
      "teams.closing",
      "teams.closingCancelled",
      "teams.suspended",
    ]);
  });

  test("a cancelled closure deletes nothing and stays suspended", async () => {
    await staff(() => closeTeam(TEAM_A));
    await staff(() => cancelTeamClosure(TEAM_A));
    assert.equal(await runDueTeamClosures(new Date(Date.now() + 30 * DAY)), 0);
    const [t] = await db
      .select({ s: teamsTable.suspendedAt, at: teamsTable.terminateAfter })
      .from(teamsTable)
      .where(eq(teamsTable.id, TEAM_A));
    assert.ok(t.s);
    assert.equal(t.at, null);
    await staff(() => reactivateTeam(TEAM_A));
  });

  test("the sweep does nothing while this Deplo is frozen for a move", async () => {
    await staff(() => closeTeam(TEAM_A));
    const now = nowIso();
    await db.insert(deploMoves).values({
      id: "dmove_1",
      side: "target",
      state: "copying",
      startedBy: "test",
      createdAt: now,
      updatedAt: now,
    });
    invalidateFrozen();
    assert.equal(await runDueTeamClosures(new Date(Date.now() + 30 * DAY)), 0);
    assert.equal((await db.select().from(teamsTable)).length, 2);
  });

  const copied = (
    id: string,
    state: string,
    finishedAt: string | null = null,
  ) => {
    const now = nowIso();
    return db
      .insert(deploMoves)
      .values({
        id,
        side: "source",
        state,
        startedBy: "test",
        finishedAt,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: deploMoves.id,
        set: { state, finishedAt },
      });
  };
  const hourAgo = () => new Date(Date.now() - 3_600_000).toISOString();
  const due = () => new Date(Date.now() + 30 * DAY);
  const held = async () =>
    (await staff(() => listInstanceTeams())).find((t) => t.id === TEAM_A)
      ?.closureHeld;

  test("while this Deplo is being copied no closure runs; a code nobody used or a cancelled copy holds none", async () => {
    await staff(() => closeTeam(TEAM_A));
    await copied("dmove_old", "copying");
    await runLifecycleSweep(due());
    assert.equal(await runDueTeamClosures(due()), 0);
    // The date stands: a cancelled copy lets the closure run.
    assert.equal(await held(), false);
    for (const state of ["armed", "bound", "cancelled"]) {
      await copied("dmove_old", state);
      assert.equal(await closureHeld(null), false, state);
    }
    assert.equal(await runDueTeamClosures(due()), 1);
    await waitForTeardowns();
  });

  test("a closure decided before the copy ended is held, and runs once cancelled and closed again", async () => {
    await staff(() => closeTeam(TEAM_A));
    await copied("dmove_old", "done", nowIso());
    await runLifecycleSweep(due());
    assert.equal(await runDueTeamClosures(due()), 0);
    assert.equal(await held(), true);

    // Closing it again without cancelling keeps the first decision, as it keeps its date.
    await staff(() => closeTeam(TEAM_A));
    assert.equal(await held(), true);

    await new Promise((r) => setTimeout(r, 5));
    await staff(() => cancelTeamClosure(TEAM_A));
    const [cancelled] = await db
      .select({ since: teamsTable.closingSince })
      .from(teamsTable)
      .where(eq(teamsTable.id, TEAM_A));
    assert.equal(cancelled!.since, null);
    assert.equal(await held(), false);
    await staff(() => closeTeam(TEAM_A));
    assert.equal(await held(), false);
    assert.equal(await runDueTeamClosures(due()), 1);
    await waitForTeardowns();
  });

  test("a closure decided after one copy is held by the next, and a cancelled copy changes nothing", async () => {
    await copied("dmove_1", "done", hourAgo());
    await staff(() => closeTeam(TEAM_A));
    assert.equal(await held(), false);
    await copied("dmove_2", "copying");
    assert.equal(await runDueTeamClosures(due()), 0);
    await copied("dmove_2", "done", nowIso());
    assert.equal(await held(), true);
    assert.equal(await runDueTeamClosures(due()), 0);
    await copied("dmove_2", "cancelled");
    assert.equal(await held(), false);
    assert.equal(await runDueTeamClosures(due()), 1);
    await waitForTeardowns();
  });

  test("a closure with no decision date is held only on a copied Deplo", async () => {
    await staff(() => closeTeam(TEAM_A));
    await db.update(teamsTable).set({ closingSince: null });
    await copied("dmove_old", "done", hourAgo());
    assert.equal(await held(), true);
    assert.equal(await runDueTeamClosures(due()), 0);
    await db.delete(deploMoves);
    assert.equal(await held(), false);
    assert.equal(await runDueTeamClosures(due()), 1);
    await waitForTeardowns();
  });

  test("staff cannot close the only team they are in; another admin can, and with a second team they can too", async () => {
    await assert.rejects(
      staff(() => closeTeam(TEAM_B)),
      refusal("teams.closing.onlyTeam"),
    );
    const [b] = await db
      .select({ s: teamsTable.suspendedAt, at: teamsTable.terminateAfter })
      .from(teamsTable)
      .where(eq(teamsTable.id, TEAM_B));
    assert.deepEqual(b, { s: null, at: null }, "nothing was stopped");

    // Not in it: closing it takes no team from them.
    await staff(() => closeTeam(TEAM_A));
    await staff(() => cancelTeamClosure(TEAM_A));

    await db.insert(memberships).values({
      id: "mem_staff_in_a",
      userId: STAFF,
      teamId: TEAM_A,
      role: "member",
      createdAt: nowIso(),
    });
    // One request closing both: the second sees what the first did.
    const both = await staff(() =>
      withRequestCache(async () => {
        const at = await closeTeam(TEAM_B);
        await assert.rejects(
          closeTeam(TEAM_A),
          refusal("teams.closing.onlyTeam"),
        );
        // Asked again for a team already closing: its date, as before.
        assert.equal(await closeTeam(TEAM_B), at);
        return at;
      }),
    );
    assert.ok(both);
    assert.deepEqual(
      (await teamsForUser(STAFF)).map((t) => t.id),
      [TEAM_A],
    );
  });

  test("only an instance admin closes or cancels", async () => {
    await assert.rejects(as(USER_1, () => closeTeam(TEAM_A)));
    await staff(() => closeTeam(TEAM_A));
    await assert.rejects(as(USER_1, () => cancelTeamClosure(TEAM_A)));
  });
});

test("staff see every team with its state", async () => {
  await staff(() => suspendTeam(TEAM_A, "unpaid"));
  await writeTeamCeiling(TEAM_B, ["deploy_apps"], { actor: "test" });
  const rows = await staff(() => listInstanceTeams());
  const a = rows.find((r) => r.id === TEAM_A)!;
  assert.equal(a.suspendedReason, "unpaid");
  assert.equal(a.appCount, 2);
  assert.equal(a.ceiling, null);
  assert.deepEqual(rows.find((r) => r.id === TEAM_B)!.ceiling, [
    "view",
    "deploy_apps",
  ]);
  await assert.rejects(as(USER_1, () => listInstanceTeams()));
});

describe("Deplo's own copies pass the suspension (decision 2026-12-25)", () => {
  test("a Deplo move's deploy passes it; a hook's still does not", async () => {
    await staff(() => suspendTeam(TEAM_A));
    await assert.rejects(
      startDeployment("prj_live", { creator: "hook" }),
      refusal("teams.suspended.readOnly"),
    );
    const id = await startDeployment("prj_live", {
      creator: "move",
      pastSuspension: true,
    });
    assert.ok(id);
  });

  test("an App leaving a removed server is copied while its team is suspended", async () => {
    await seedServer(db, "srv_2");
    await staff(() => suspendTeam(TEAM_A));
    await relocateAppOffServer(
      "prj_live",
      "srv_2",
      { id: STAFF, name: STAFF },
      "server removed",
    );
    const [app] = await db
      .select({ serverId: appsTable.serverId })
      .from(appsTable)
      .where(eq(appsTable.id, "prj_live"));
    assert.equal(app.serverId, "srv_2");
    const deps = await db
      .select({ id: deploymentsTable.id })
      .from(deploymentsTable)
      .where(eq(deploymentsTable.appId, "prj_live"));
    assert.equal(deps.length, 1, "its deploy was queued");
    assert.equal(
      (await db.select().from(suspensionRunning)).length,
      2,
      "reactivation still knows it ran",
    );
  });

  test("a deploy that lands in a suspended team leaves its App stopped", async () => {
    await staff(() => suspendTeam(TEAM_A));
    await db
      .update(appsTable)
      .set({ status: "active" })
      .where(eq(appsTable.id, "prj_live"));
    calls = [];
    await holdIfSuspended("dpl_x", "prj_live");
    assert.deepEqual(calls, ["stop live"]);
    const [app] = await db
      .select({ status: appsTable.status })
      .from(appsTable)
      .where(eq(appsTable.id, "prj_live"));
    assert.equal(app.status, "idle");

    await seedApp(db, {
      id: "prj_b",
      teamId: TEAM_B,
      slug: "bee",
      status: "active",
    });
    calls = [];
    await holdIfSuspended("dpl_y", "prj_b");
    assert.deepEqual(calls, [], "another team's deploy is left alone");
  });
});

describe("an extension acting alone (decision 2026-12-25)", () => {
  const badge = (capability: ExtensionBadge["capability"]): ExtensionBadge => ({
    slug: "acme",
    installationId: "ext_1",
    capability,
    scope: null,
  });
  const alone = <T>(cap: ExtensionBadge["capability"], fn: () => Promise<T>) =>
    runWithIdentity({ teamId: TEAM_A, extension: badge(cap) }, fn);

  test("a suspended team refuses its write and allows its read", async () => {
    await staff(() => suspendTeam(TEAM_A));
    await assert.rejects(
      alone("control_apps", () => startApp("prj_idle")),
      refusal("teams.suspended.readOnly"),
    );
    assert.equal(
      await alone("view_logs", () => hasCapability("view_logs")),
      true,
    );
    assert.equal(
      await alone("deploy_apps", () => hasCapability("deploy_apps")),
      false,
    );
  });

  test("a ceiling does not bound it", async () => {
    await writeTeamCeiling(TEAM_A, ["deploy_apps"], { actor: "test" });
    assert.equal(
      await alone("control_apps", () => hasCapability("control_apps")),
      true,
    );
  });
});

describe("the link to pay (decision 2026-12-25)", () => {
  beforeEach(sellsPlans);

  test("a standard Deplo has none, and suspends all the same", async () => {
    delete (globalThis as Record<symbol, unknown>)[PROFILE];
    const url = "https://pay.example.com/a";
    await assert.rejects(
      staff(() => suspendTeam(TEAM_A, null, url)),
      refusal("teams.hostingOnly"),
    );
    await staff(() => suspendTeam(TEAM_A, "late", ""));
    await assert.rejects(
      staff(() => setTeamSuspensionPayUrl(TEAM_A, url)),
      refusal("teams.hostingOnly"),
    );
    await staff(() => setTeamSuspensionPayUrl(TEAM_A, null));
    assert.equal(await link(), null);
  });

  const link = async () =>
    (
      await db
        .select({ url: teamsTable.suspendedPayUrl })
        .from(teamsTable)
        .where(eq(teamsTable.id, TEAM_A))
    )[0].url;

  test("comes with the suspension, shows on the banner, and goes with the reactivation", async () => {
    await staff(() =>
      suspendTeam(TEAM_A, null, " https://pay.example.com/inv/42 "),
    );
    assert.equal(await link(), "https://pay.example.com/inv/42");
    assert.equal(
      (await as(USER_1, () => activeTeamLifecycle())).payUrl,
      "https://pay.example.com/inv/42",
    );
    await staff(() => reactivateTeam(TEAM_A));
    assert.equal(await link(), null);
    assert.equal((await as(USER_1, () => activeTeamLifecycle())).payUrl, null);
  });

  test("is optional", async () => {
    await staff(() => suspendTeam(TEAM_A));
    assert.equal(await link(), null);
  });

  test("a second suspension replaces, removes or keeps the link, and stops nothing", async () => {
    await staff(() => suspendTeam(TEAM_A, null, "https://pay.example.com/a"));
    calls = [];
    const again = (payUrl?: string | null) =>
      applyTeamSuspension(TEAM_A, { payUrl, actor: "hosting" });
    await again("https://pay.example.com/b");
    assert.equal(await link(), "https://pay.example.com/b");
    await again();
    assert.equal(await link(), "https://pay.example.com/b");
    await staff(() => suspendTeam(TEAM_A, null, null));
    assert.equal(await link(), "https://pay.example.com/b", "a blank dialog");
    await again(null);
    assert.equal(await link(), null);
    assert.deepEqual(calls, []);
  });

  test("closing a suspended team keeps its link", async () => {
    await staff(() => suspendTeam(TEAM_A, null, "https://pay.example.com/a"));
    await staff(() => closeTeam(TEAM_A));
    assert.equal(await link(), "https://pay.example.com/a");
  });

  test("only an absolute https address", async () => {
    for (const bad of [
      "http://pay.example.com",
      "pay.example.com",
      "/pay",
      "javascript:alert(1)",
    ])
      await assert.rejects(
        staff(() => suspendTeam(TEAM_A, null, bad)),
        refusal("teams.suspended.payUrlInvalid"),
        bad,
      );
    const [t] = await db
      .select({ s: teamsTable.suspendedAt })
      .from(teamsTable)
      .where(eq(teamsTable.id, TEAM_A));
    assert.equal(t.s, null, "nothing was suspended");
  });

  test("at most 2048 characters", async () => {
    const base = "https://pay.example.com/";
    const longest = base + "a".repeat(2048 - base.length);
    await assert.rejects(
      staff(() => suspendTeam(TEAM_A, null, `${longest}a`)),
      refusal("teams.suspended.payUrlTooLong"),
    );
    await staff(() => suspendTeam(TEAM_A, null, longest));
    assert.equal(await link(), longest);
  });
});

test("the ungated twins read teams and Apps, and write the grace period, with nobody signed in", async () => {
  assert.deepEqual(
    await readInstanceTeams(),
    await staff(() => listInstanceTeams()),
  );
  const apps = await readInstanceTeamApps(TEAM_A);
  assert.deepEqual(apps.map((a) => a.id).sort(), ["prj_idle", "prj_live"]);
  assert.deepEqual(apps, await staff(() => listInstanceTeamApps(TEAM_A)));
  await assert.rejects(as(USER_1, () => listInstanceTeamApps(TEAM_A)));

  await db.delete(activities);
  assert.equal(await writeTeamClosureGraceDays(3, { actor: "hosting" }), 3);
  assert.equal(await teamClosureGraceDays(), 3);
  const [row] = await db.select().from(activities);
  assert.deepEqual([row!.teamId, row!.actor], [null, "hosting"]);
});
