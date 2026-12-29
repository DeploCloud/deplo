import { test, describe, beforeEach } from "node:test";
import assert from "node:assert/strict";

import { eq } from "drizzle-orm";
import { graphql } from "graphql";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { deployments } from "../../db/schema/control-plane/deployments";
import { suspensionRunning } from "../../db/schema/control-plane/identity";
import {
  runWithIdentity,
  type ExtensionBadge,
} from "../../auth/request-context";
import { getCurrentUser } from "../../auth/current-user";
import { getActiveTeamId, reachableCapabilities } from "../../membership";
import { startDeployment } from "../../deploy/build/deploy-start";
import {
  commitOutcome,
  holdIfSuspended,
} from "../../deploy/build/deployment-state";
import { listSchedulableJobs } from "../../crons/runner/targets";
import { schema } from "../../graphql/schema";
import type { GraphQLContext } from "../../graphql/context";
import { runTool } from "../../mcp/run-tool-test-helpers";
import { hasAppCapability, requireAppCapability } from "../node-access";
import { listApps } from "../apps/listing";
import { startApp } from "../apps/lifecycle";
import { stopDeploymentRun } from "../deployments/cancel-and-delete";
import { listDeployments } from "../deployments/deployment-queries";
import { restoreBackup } from "../backups/restore";
import { prepareUploadRestore } from "../backups/upload-restore";
import { TEAM_A, USER_1 } from "../identity-test-helpers";
import { seedApp, seedDeployment } from "../app-graph-test-helpers";
import { assertTeamWritable } from "./bounds";
import { reactivateTeam, suspendTeam } from "./suspension";
import {
  appSuspension,
  cancelAppClosure,
  closeApp,
  reactivateApp,
  setAppSuspensionPayUrl,
  suspendApp,
  suspendedAppPayUrl,
} from "./app-suspension";
import { listInstanceTeamApps, listInstanceTeams } from "./list";
import { retryPendingStops } from "./sweep";
import {
  PROFILE,
  appLifecycleFixture,
  as,
  db,
  fake,
  instanceActivity,
  pg,
  refusal,
  sellsPlans,
  staff,
  status,
} from "./app-lifecycle-test-helpers";

appLifecycleFixture();

const APP_SUSPENDED =
  "This App is suspended, so it can't be changed. Its backups can still be downloaded.";
const remembered = async () =>
  (
    await db
      .select({
        kind: suspensionRunning.kind,
        id: suspensionRunning.id,
        appId: suspensionRunning.appId,
      })
      .from(suspensionRunning)
  )
    .map((r) => `${r.kind}:${r.id}@${r.appId ?? "team"}`)
    .sort();

describe("suspending one App (DEP-279)", () => {
  test("the pay link changes while suspended, nothing restarts", async () => {
    await sellsPlans();
    await staff(() => suspendApp("prj_web", null, "https://pay.example/old"));
    fake.calls = [];
    await assert.rejects(
      as(USER_1, () => setAppSuspensionPayUrl("prj_web", null)),
    );
    await assert.rejects(
      staff(() => setAppSuspensionPayUrl("prj_web", "http://pay.example")),
      refusal("teams.suspended.payUrlInvalid"),
    );
    await staff(() =>
      setAppSuspensionPayUrl("prj_web", "https://pay.example/new"),
    );
    assert.equal(
      await as(USER_1, () => suspendedAppPayUrl("prj_web")),
      "https://pay.example/new",
    );
    await staff(() => setAppSuspensionPayUrl("prj_web", ""));
    assert.equal(await as(USER_1, () => suspendedAppPayUrl("prj_web")), null);
    assert.deepEqual(fake.calls, []);
    assert.deepEqual((await instanceActivity()).sort(), [
      "apps.payUrlChanged",
      "apps.payUrlRemoved",
      "apps.suspended",
    ]);
  });

  test("the pay link cannot be set on an App that is not suspended", async () => {
    await sellsPlans();
    await assert.rejects(
      staff(() => setAppSuspensionPayUrl("prj_web", "https://pay.example")),
      refusal("apps.notSuspended"),
    );
  });

  test("stops it and its previews, remembers them, and leaves only that App read-only", async () => {
    const r = await staff(() => suspendApp("prj_web", "unpaid"));
    assert.deepEqual(r.failed, []);
    assert.deepEqual(fake.calls.sort(), [
      "stopStack web",
      "stopStack web__pr-1",
    ]);
    assert.deepEqual(await remembered(), [
      "app:prj_web@prj_web",
      "preview:pv_1@prj_web",
    ]);
    assert.equal(await status("prj_web"), "idle");
    assert.equal(await status("prj_other"), "active");

    await as(USER_1, async () => {
      await assert.rejects(
        requireAppCapability("prj_web", "deploy_apps"),
        refusal("apps.suspended.readOnly"),
      );
      // Reading, and downloading backups (restore_backups), stay.
      assert.equal(await hasAppCapability("prj_web", "view_logs"), true);
      assert.equal(await hasAppCapability("prj_web", "restore_backups"), true);
      await requireAppCapability("prj_other", "deploy_apps");
    });
    // Hooks and pushes reach a deploy without a member's gate.
    await assert.rejects(
      startDeployment("prj_web", { creator: "hook" }),
      refusal("apps.suspended.readOnly"),
    );
    await assertTeamWritable(TEAM_A);
    await assert.rejects(
      assertTeamWritable(TEAM_A, "prj_web"),
      refusal("apps.suspended.readOnly"),
    );
  });

  test("its cron jobs wait, the other App's run", async () => {
    await db.update(appsTable).set({ cronEnabled: true });
    await pg.exec(`insert into cron_jobs (id, team_id, target_kind, app_id, name, schedule, command, created_at, updated_at) values
      ('cron_web', '${TEAM_A}', 'app', 'prj_web', 'tick', '* * * * *', 'true', now(), now()),
      ('cron_other', '${TEAM_A}', 'app', 'prj_other', 'tick', '* * * * *', 'true', now(), now())`);
    await staff(() => suspendApp("prj_web"));
    assert.deepEqual(
      (await listSchedulableJobs()).map((j) => j.job.id),
      ["cron_other"],
    );
  });

  test("a second suspend changes nothing; reactivation starts what ran and gives it back", async () => {
    await staff(() => suspendApp("prj_web"));
    fake.calls.splice(0);
    await staff(() => suspendApp("prj_web"));
    assert.equal(fake.calls.length, 0);
    const r = await staff(() => reactivateApp("prj_web"));
    assert.deepEqual(r.failed, []);
    assert.equal(await status("prj_web"), "active");
    assert.ok(fake.calls.includes("startStack web__pr-1"), fake.calls.join());
    assert.deepEqual(await remembered(), [], "the memory is spent");
    await as(USER_1, () => requireAppCapability("prj_web", "deploy_apps"));
  });

  test("only an instance admin suspends, reactivates, closes or keeps, and the activity says so", async () => {
    await assert.rejects(as(USER_1, () => suspendApp("prj_web")));
    await assert.rejects(as(USER_1, () => reactivateApp("prj_web")));
    await assert.rejects(as(USER_1, () => closeApp("prj_web")));
    await assert.rejects(as(USER_1, () => cancelAppClosure("prj_web")));
    await staff(() => suspendApp("prj_web"));
    await staff(() => reactivateApp("prj_web"));
    await staff(() => closeApp("prj_web"));
    await staff(() => cancelAppClosure("prj_web"));
    assert.deepEqual(await instanceActivity(), [
      "apps.suspended",
      "apps.reactivated",
      "apps.suspended",
      "apps.closing",
      "apps.closingCancelled",
    ]);
  });

  test("inside a suspended team the App keeps its own memory, either way round", async () => {
    await staff(() => suspendTeam(TEAM_A));
    await staff(() => suspendApp("prj_web"));
    assert.deepEqual(await remembered(), [
      "app:prj_other@team",
      "app:prj_web@prj_web",
      "preview:pv_1@prj_web",
    ]);
    await staff(() => reactivateTeam(TEAM_A));
    assert.equal(await status("prj_other"), "active");
    assert.equal(await status("prj_web"), "idle", "still suspended on its own");
    await staff(() => reactivateApp("prj_web"));
    assert.equal(await status("prj_web"), "active");

    await staff(() => suspendApp("prj_web"));
    await staff(() => suspendTeam(TEAM_A));
    await staff(() => reactivateApp("prj_web"));
    assert.equal(await status("prj_web"), "idle", "its team still holds it");
    assert.ok((await remembered()).includes("app:prj_web@team"));
    await staff(() => reactivateTeam(TEAM_A));
    assert.equal(await status("prj_web"), "active");
  });

  test("the pages learn it from the server: the App's own, its team's, or none", async () => {
    await staff(() => suspendApp("prj_web"));
    await as(USER_1, async () => {
      assert.equal(await appSuspension("prj_web"), "app");
      assert.equal(await appSuspension("prj_other"), null);
      const cards = await listApps();
      assert.deepEqual(
        Object.fromEntries(cards.map((a) => [a.id, a.readOnly])),
        { prj_web: true, prj_other: false },
      );
      const rows = await listDeployments();
      assert.ok(rows.length > 0);
      assert.ok(rows.every((d) => d.appReadOnly === (d.appId === "prj_web")));
    });
    await staff(() => reactivateApp("prj_web"));
    await staff(() => suspendTeam(TEAM_A));
    await as(USER_1, async () => {
      assert.equal(await appSuspension("prj_other"), "team");
      assert.ok((await listApps()).every((a) => a.readOnly));
    });
  });

  test("staff see a team's Apps with their state and address", async () => {
    await staff(() => suspendApp("prj_web", "unpaid"));
    await db
      .update(appsTable)
      .set({ productionUrl: "https://web.acme.com" })
      .where(eq(appsTable.id, "prj_web"));
    const apps = await staff(() => listInstanceTeamApps(TEAM_A));
    const web = apps.find((a) => a.id === "prj_web")!;
    assert.equal(web.suspendedReason, "unpaid");
    assert.equal(apps.find((a) => a.id === "prj_other")!.suspendedAt, null);
    assert.equal(web.productionUrl, "https://web.acme.com");
    await assert.rejects(as(USER_1, () => listInstanceTeamApps(TEAM_A)));
  });

  test("a write on a suspended App says so over GraphQL and MCP", async () => {
    await staff(() => suspendApp("prj_web"));
    const mcp = await runTool({ userId: USER_1, teamId: TEAM_A }, "stop_app", {
      appId: "prj_web",
    });
    assert.equal(mcp.error, APP_SUSPENDED);
    const res = await as(USER_1, async () => {
      const ctx: GraphQLContext = {
        viewer: await getCurrentUser(),
        teamId: await getActiveTeamId(),
        capabilities: await reachableCapabilities(),
        via: "cookie",
        identity: null,
        teamSuspended: false,
      };
      return graphql({
        schema,
        source: `mutation { redeploy(id: "prj_web") { id } }`,
        contextValue: ctx,
      });
    });
    assert.deepEqual(
      res.errors?.map((e) => e.message),
      [APP_SUSPENDED],
    );
  });

  test("a restore into it is refused, from a run or an upload", async () => {
    await staff(() => suspendApp("prj_web"));
    await assert.rejects(
      as(USER_1, () => restoreBackup("r_web")),
      refusal("apps.suspended.readOnly"),
    );
    await assert.rejects(
      as(USER_1, () =>
        prepareUploadRestore({
          kind: "app",
          targetId: "prj_web",
          recoveryKey: "key",
          body: new ReadableStream(),
        }),
      ),
      refusal("apps.suspended.readOnly"),
    );
  });
});

describe("the link to pay (decision 2026-12-25)", () => {
  beforeEach(sellsPlans);

  test("a standard Deplo has none, and suspends all the same", async () => {
    delete (globalThis as Record<symbol, unknown>)[PROFILE];
    const url = "https://pay.example.com/a";
    await assert.rejects(
      staff(() => suspendApp("prj_web", null, url)),
      refusal("teams.hostingOnly"),
    );
    await staff(() => suspendApp("prj_web", "late", ""));
    await assert.rejects(
      staff(() => setAppSuspensionPayUrl("prj_web", url)),
      refusal("teams.hostingOnly"),
    );
    assert.equal(await link(), null);
  });

  const link = async () =>
    (
      await db
        .select({ url: appsTable.suspendedPayUrl })
        .from(appsTable)
        .where(eq(appsTable.id, "prj_web"))
    )[0].url;

  test("comes with the App's suspension, shows on its notice, and goes with the reactivation", async () => {
    await staff(() =>
      suspendApp("prj_web", null, " https://pay.example.com/inv/42 "),
    );
    assert.equal(await link(), "https://pay.example.com/inv/42");
    assert.equal(
      await as(USER_1, () => suspendedAppPayUrl("prj_web")),
      "https://pay.example.com/inv/42",
    );
    await staff(() => suspendApp("prj_web", null, "https://pay.example.com/b"));
    assert.equal(await link(), "https://pay.example.com/b");
    await staff(() => suspendApp("prj_web", null, ""));
    assert.equal(await link(), "https://pay.example.com/b", "a blank dialog");
    await staff(() => reactivateApp("prj_web"));
    assert.equal(await link(), null);
    assert.equal(await as(USER_1, () => suspendedAppPayUrl("prj_web")), null);
  });

  test("is optional, https only, and at most 2048 characters", async () => {
    await staff(() => suspendApp("prj_other"));
    assert.equal(
      (
        await db
          .select({ url: appsTable.suspendedPayUrl })
          .from(appsTable)
          .where(eq(appsTable.id, "prj_other"))
      )[0].url,
      null,
    );
    for (const bad of ["http://pay.example.com", "pay.example.com", "/pay"])
      await assert.rejects(
        staff(() => suspendApp("prj_web", null, bad)),
        refusal("teams.suspended.payUrlInvalid"),
        bad,
      );
    const base = "https://pay.example.com/";
    const longest = base + "a".repeat(2048 - base.length);
    await assert.rejects(
      staff(() => suspendApp("prj_web", null, `${longest}a`)),
      refusal("teams.suspended.payUrlTooLong"),
    );
    assert.equal(await status("prj_web"), "active", "nothing was suspended");
    await staff(() => suspendApp("prj_web", null, longest));
    assert.equal(await link(), longest);
  });
});

describe("Deplo's own copies pass an App's suspension (decision 2026-12-25)", () => {
  test("a Deplo move's deploy passes it; a hook's still does not", async () => {
    await staff(() => suspendApp("prj_web"));
    await assert.rejects(
      startDeployment("prj_web", { creator: "hook" }),
      refusal("apps.suspended.readOnly"),
    );
    assert.ok(
      await startDeployment("prj_web", {
        creator: "move",
        pastSuspension: true,
      }),
    );
  });

  test("a deploy that lands on a suspended App leaves it stopped, and only it", async () => {
    await staff(() => suspendApp("prj_web"));
    await db
      .update(appsTable)
      .set({ status: "active" })
      .where(eq(appsTable.id, "prj_web"));
    fake.calls = [];
    await holdIfSuspended("dpl_x", "prj_web");
    assert.deepEqual(fake.calls, ["stopStack web"]);
    assert.equal(await status("prj_web"), "idle");
    fake.calls = [];
    await holdIfSuspended("dpl_y", "prj_other");
    assert.deepEqual(fake.calls, [], "the team's other App is left alone");
  });
});

describe("a deploy the suspension stopped", () => {
  const landed = () =>
    commitOutcome(
      "dpl_first",
      {
        kind: "app",
        appId: "prj_new",
        teamId: TEAM_A,
        name: "new",
        slug: "new",
      },
      { status: "ready" },
      { status: "active" },
    );
  beforeEach(async () => {
    await seedApp(db, { id: "prj_new", slug: "new", status: "building" });
    await seedDeployment(db, {
      id: "dpl_first",
      appId: "prj_new",
      status: "building",
    });
  });

  test("and its server finished anyway does not stay up, nor start at the reactivation", async () => {
    await staff(() => suspendTeam(TEAM_A));
    fake.calls = [];
    assert.equal(await landed(), false);
    assert.deepEqual(fake.calls, ["stopStack new"]);
    assert.equal(await status("prj_new"), "idle");
    fake.calls = [];
    await staff(() => reactivateTeam(TEAM_A));
    assert.ok(!fake.calls.includes("startStack new"), fake.calls.join());
  });

  test("a Stop build that came too late leaves what went live, and says so", async () => {
    await stopDeploymentRun("dpl_first", "prj_new");
    assert.equal(await status("prj_new"), "idle");
    assert.equal(await landed(), true);
    assert.deepEqual(fake.calls, []);
    assert.equal(await status("prj_new"), "active");
    const [dep] = await db
      .select({ status: deployments.status })
      .from(deployments)
      .where(eq(deployments.id, "dpl_first"));
    assert.equal(dep.status, "ready");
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

  test("only reads a suspended App; the team's other Apps stay writable", async () => {
    await staff(() => suspendApp("prj_web"));
    await db.update(appsTable).set({ status: "idle" });
    await assert.rejects(
      alone("control_apps", () => startApp("prj_web")),
      refusal("apps.suspended.readOnly"),
    );
    assert.equal(
      await alone("view_logs", () => hasAppCapability("prj_web", "view_logs")),
      true,
    );
    assert.equal(
      await alone("control_apps", () =>
        hasAppCapability("prj_other", "control_apps"),
      ),
      true,
    );
  });
});

describe("a server that did not answer (DEP-279)", () => {
  test("leaves the App's stop pending, shown to staff, until the sweep gets through", async () => {
    fake.offline = true;
    const r = await staff(() => suspendApp("prj_web"));
    assert.deepEqual(r.failed.map((f) => f.name).sort(), [
      "prj_web",
      "web__pr-1",
    ]);
    assert.equal(await status("prj_web"), "active", "it still runs");
    const team = (await staff(() => listInstanceTeams())).find(
      (t) => t.id === TEAM_A,
    )!;
    assert.deepEqual(team.pendingStops.sort(), ["prj_web", "web__pr-1"]);
    const [web] = (await staff(() => listInstanceTeamApps(TEAM_A))).filter(
      (a) => a.id === "prj_web",
    );
    assert.equal(web.pendingStops.length, 2);

    assert.equal(await retryPendingStops(), 0, "still not answering");
    fake.offline = false;
    assert.equal(await retryPendingStops(), 2);
    assert.equal(await status("prj_web"), "idle");
    const after = (await staff(() => listInstanceTeams())).find(
      (t) => t.id === TEAM_A,
    )!;
    assert.deepEqual(after.pendingStops, []);
  });

  test("the same for a whole team, and a reactivation in between wins", async () => {
    fake.offline = true;
    await staff(() => suspendTeam(TEAM_A));
    fake.offline = false;
    await staff(() => reactivateTeam(TEAM_A));
    fake.calls.splice(0);
    assert.equal(await retryPendingStops(), 0);
    assert.ok(
      !fake.calls.some((c) => c.startsWith("stopStack")),
      fake.calls.join(),
    );

    fake.offline = true;
    await staff(() => suspendTeam(TEAM_A));
    fake.offline = false;
    assert.equal(await retryPendingStops(), 3);
    assert.equal(await status("prj_other"), "idle");
  });
});
