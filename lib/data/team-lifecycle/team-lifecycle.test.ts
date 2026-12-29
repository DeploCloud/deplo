import { test, describe, beforeEach } from "node:test";
import assert from "node:assert/strict";

import { eq } from "drizzle-orm";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { activities } from "../../db/schema/control-plane/activity";
import {
  suspensionRunning,
  teams as teamsTable,
} from "../../db/schema/control-plane/identity";
import { runWithIdentity } from "../../auth/request-context";
import { hasCapability, requireCapability } from "../../membership";
import { startDeployment } from "../../deploy/build/deploy-start";
import { holdIfSuspended } from "../../deploy/build/deployment-state";
import { deployments as deploymentsTable } from "../../db/schema/control-plane/deployments";
import { relocateAppOffServer } from "../apps/source";
import type { ExtensionBadge } from "../../auth/request-context";
import { listSchedulableJobs } from "../../crons/runner/targets";
import { TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { seedApp, seedServer } from "../app-graph-test-helpers";
import { startApp } from "../apps/lifecycle";
import { requireBackupCapability } from "../backups/target-access";
import { assertTeamWritable, SUSPENDED_READS } from "./bounds";
import { activeTeamLifecycle, writeTeamCeiling } from "./ceiling";
import {
  applyTeamSuspension,
  reactivateTeam,
  setTeamSuspensionPayUrl,
  suspendTeam,
  teamState,
} from "./suspension";
import {
  closeTeam,
  teamClosureGraceDays,
  writeTeamClosureGraceDays,
} from "./closure";
import {
  listInstanceTeamApps,
  listInstanceTeams,
  readInstanceTeamApps,
  readInstanceTeams,
} from "./list";
import {
  PROFILE,
  STAFF,
  as,
  asHosting,
  db,
  fake,
  instanceActivity,
  pg,
  refusal,
  staff,
  teamLifecycleFixture,
} from "./team-lifecycle-test-helpers";

teamLifecycleFixture();

// Payment links belong to a hosting Deplo, which asks its staff for a second factor.
const sellsPlans = async () => {
  asHosting();
  await pg.exec(
    `update users set two_factor_enabled = true where id = '${STAFF}'`,
  );
};

describe("suspension (DEP-279)", () => {
  test("the pay link changes while suspended, nothing restarts", async () => {
    await sellsPlans();
    await staff(() => suspendTeam(TEAM_A, null, "https://pay.example/old"));
    fake.calls = [];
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
    assert.deepEqual(fake.calls, []);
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
    assert.deepEqual(fake.calls.sort(), ["stop db-pg", "stop live"]);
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
    fake.calls = [];
    await staff(() => suspendTeam(TEAM_A));
    assert.deepEqual(fake.calls, []);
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
    fake.calls = [];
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
    assert.ok(!fake.calls.some((c) => c.includes("idle")), fake.calls.join());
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
    fake.calls = [];
    await staff(() => reactivateTeam(TEAM_A));
    const rows = await db
      .select({ id: appsTable.id, s: appsTable.status })
      .from(appsTable)
      .where(eq(appsTable.teamId, TEAM_A));
    assert.deepEqual(
      rows.map((x) => `${x.id}:${x.s}`).sort(),
      ["prj_idle:idle", "prj_live2:active", "prj_live:active"].sort(),
    );
    const started = fake.calls.filter((c) => !c.startsWith("stop"));
    assert.equal(started.length, 2, fake.calls.join());
    assert.ok(
      started.some((c) => c.endsWith(" live")),
      fake.calls.join(),
    );
    assert.ok(
      started.some((c) => c.endsWith(" live2")),
      fake.calls.join(),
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
    fake.calls = [];
    await holdIfSuspended("dpl_x", "prj_live");
    assert.deepEqual(fake.calls, ["stop live"]);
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
    fake.calls = [];
    await holdIfSuspended("dpl_y", "prj_b");
    assert.deepEqual(fake.calls, [], "another team's deploy is left alone");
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
    fake.calls = [];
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
    assert.deepEqual(fake.calls, []);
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
