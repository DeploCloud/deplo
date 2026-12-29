import { test, describe, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { and, eq, isNotNull } from "drizzle-orm";
import { graphql } from "graphql";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import {
  appPreviews,
  deployments,
  pendingTeardowns,
} from "../../db/schema/control-plane/deployments";
import { backupRuns } from "../../db/schema/control-plane/backups";
import { deploMoves } from "../../db/schema/control-plane/deplo-move";
import {
  membershipCapabilities,
  memberships,
} from "../../db/schema/control-plane/access-control";
import { activities } from "../../db/schema/control-plane/activity";
import { extensionUserGrants } from "../../db/schema/control-plane/extensions";
import {
  suspensionRunning,
  teams as teamsTable,
  users as usersTable,
} from "../../db/schema/control-plane/identity";
import {
  runWithIdentity,
  type ExtensionBadge,
} from "../../auth/request-context";
import { getCurrentUser } from "../../auth/current-user";
import {
  getActiveTeamId,
  reachableCapabilities,
  teamsForUser,
} from "../../membership";
import { SINGLE_APP_CEILING } from "../../capabilities";
import { capabilitiesForRole } from "../../membership-shared";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import { __settleAlertsForTest } from "../../notify/dispatch";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { startDeployment } from "../../deploy/build/deploy-start";
import {
  commitOutcome,
  holdIfSuspended,
} from "../../deploy/build/deployment-state";
import {
  __resetQueueForTest,
  __setRunnerForTest,
} from "../../deploy/deploy-queue";
import { listSchedulableJobs } from "../../crons/runner/targets";
import { __resetLocalLeases } from "../../scheduler/lease";
import { schema } from "../../graphql/schema";
import type { GraphQLContext } from "../../graphql/context";
import { runTool } from "../../mcp/run-tool-test-helpers";
import { nowIso } from "../../ids";
import { invalidateFrozen } from "../deplo-move/freeze";
import { hasAppCapability, requireAppCapability } from "../node-access";
import { getAppBySlug, listApps } from "../apps/listing";
import { createApp } from "../apps/create";
import { deleteApp, deleteApps } from "../apps/delete";
import { startApp } from "../apps/lifecycle";
import { stopDeploymentRun } from "../deployments/cancel-and-delete";
import { listDeployments } from "../deployments/deployment-queries";
import { restoreBackup } from "../backups/restore";
import { prepareUploadRestore } from "../backups/upload-restore";
import {
  seedIdentity,
  TEAM_A,
  TEAM_B,
  TRUNCATE_IDENTITY,
  USER_1,
} from "../identity-test-helpers";
import {
  seedApp,
  seedDeployment,
  seedPreview,
  seedServer,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";
import { seedRun, seedS3, TRUNCATE_BACKUPS } from "../backup-test-helpers";
import { withKeyedLock } from "../keyed-mutex";
import { assertTeamWritable } from "./bounds";
import { writeTeamCeiling } from "./ceiling";
import { lifecycleLock, reactivateTeam, suspendTeam } from "./suspension";
import { setTeamClosureGraceDays } from "./closure";
import {
  appSuspension,
  cancelAppClosure,
  closeApp,
  reactivateApp,
  runDueAppClosures,
  scheduleAppClosure,
  setAppSuspensionPayUrl,
  suspendApp,
  suspendedAppPayUrl,
} from "./app-suspension";
import { appTransferInfo, transferAppToTeam } from "../apps/team-transfer";
import { deleteTeamIfEmpty, setTeamDeleteWhenEmpty } from "./empty-team";
import { deletingEmptiesTeam } from "../apps/bulk";
import { createFolder, deleteFolder } from "../folders";
import { createProject, deleteProject } from "../projects/lifecycle";
import { listInstanceTeamApps, listInstanceTeams } from "./list";
import { __resetSuspendedPageForTest } from "./suspended-page";
import { retryPendingStops, runLifecycleSweep } from "./sweep";

const STAFF = "user_staff";
const ONLY_HERE = "user_only_here";
const ALSO_B = "user_also_b";
const DAY = 86_400_000;
const later = (days: number) => new Date(Date.now() + days * DAY);
const PROFILE = Symbol.for("deplo.instance-profile");
const asHosting = () => {
  (globalThis as Record<symbol, unknown>)[PROFILE] = "hosting";
};
const APP_SUSPENDED =
  "This App is suspended, so it can't be changed. Its backups can still be downloaded.";

let db: TestDb;
let pg: PGlite;
let calls: string[] = [];
let deleted: string[] = [];
let offline = false;
let refuseDeletes = false;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  __setRunnerForTest(async () => {});
  // A server that answers everything, or none at all while `offline`.
  __setAgentConnectorForTest(async () => {
    if (offline) throw new Error("the server is not answering");
    return new Proxy(
      {},
      {
        get(_t, prop: string) {
          if (prop === "close") return () => {};
          if (prop === "then") return undefined;
          return async (...args: unknown[]) => {
            if (prop === "stopStack" || prop === "startStack")
              calls.push(`${prop} ${String(args[0])}`);
            if (prop === "s3Delete" || prop === "storeDelete") {
              const t = args[0] as { objectKey?: string; key?: string };
              if (refuseDeletes)
                return { ok: false, error: "AccessDenied", deleted: 0 };
              deleted.push(t.objectKey ?? t.key ?? "");
              return { ok: true, error: "", deleted: 1 };
            }
            if (prop === "hello")
              return { ok: true, capabilities: ["backup", "backup-store"] };
            if (prop === "listInstances") return [];
            if (prop === "readStack") return { exists: false, yaml: "" };
            return { ok: true, error: "" };
          };
        },
      },
    ) as unknown as AgentConnection;
  });
});
after(async () => {
  __resetSuspendedPageForTest();
  __resetQueueForTest();
  __setAgentConnectorForTest();
  __resetTestDb();
  await pg.close();
});
beforeEach(async () => {
  calls = [];
  deleted = [];
  offline = false;
  refuseDeletes = false;
  delete (globalThis as Record<symbol, unknown>)[PROFILE];
  __resetSuspendedPageForTest();
  await pg.exec(`${TRUNCATE_BACKUPS}
    ${TRUNCATE_PROJECT_GRAPH}
    truncate table cron_jobs, deplo_moves, team_ceilings, suspension_running, activities, extension_user_grants restart identity cascade;
    ${TRUNCATE_IDENTITY}`);
  invalidateFrozen();
  __resetLocalLeases();
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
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
  await seedApp(db, { id: "prj_web", slug: "web", status: "active" });
  await seedApp(db, { id: "prj_other", slug: "other", status: "active" });
  await seedPreview(db, { id: "pv_1", appId: "prj_web", prNumber: 1 });
  await seedDeployment(db, {
    id: "dep_pv",
    appId: "prj_web",
    environment: "preview",
    previewId: "pv_1",
    deployKey: "web__pr-1",
  });
  await db
    .update(appPreviews)
    .set({ latestDeploymentId: "dep_pv" })
    .where(eq(appPreviews.id, "pv_1"));
  await seedS3(db, { id: "s3_1" });
  await seedRun(db, {
    id: "r_web",
    destinationId: "s3_1",
    targetKind: "app",
    appId: "prj_web",
  });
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
const status = async (id: string) =>
  (
    await db
      .select({ s: appsTable.status })
      .from(appsTable)
      .where(eq(appsTable.id, id))
  )[0]?.s;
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
const appIds = async () =>
  (await db.select({ id: appsTable.id }).from(appsTable)).map((a) => a.id);
const teamIds = async () =>
  (await db.select({ id: teamsTable.id }).from(teamsTable))
    .map((t) => t.id)
    .sort();
const people = async () =>
  (await db.select({ id: usersTable.id }).from(usersTable))
    .map((u) => u.id)
    .sort();
// Runs `meanwhile` just before the first transaction: past every read before it, ahead of the locked one.
async function racing<T>(
  meanwhile: (db: TestDb) => Promise<unknown>,
  fn: () => Promise<T>,
): Promise<{ result: T; raced: boolean }> {
  let raced = false;
  __setTestDb(
    new Proxy(db, {
      get(target, key, receiver) {
        if (key !== "transaction") return Reflect.get(target, key, receiver);
        return async (...args: Parameters<TestDb["transaction"]>) => {
          if (!raced) {
            raced = true;
            await meanwhile(target);
          }
          return target.transaction(...args);
        };
      },
    }),
  );
  try {
    return { result: await fn(), raced };
  } finally {
    __setTestDb(db);
  }
}
const instanceActivity = async () =>
  (
    await db
      .select({ key: activities.messageKey })
      .from(activities)
      .where(
        and(eq(activities.teamId, TEAM_A), eq(activities.type, "instance")),
      )
      .orderBy(activities.seq)
  ).map((r) => r.key);

describe("suspending one App (DEP-279)", () => {
  test("the pay link changes while suspended, nothing restarts", async () => {
    await sellsPlans();
    await staff(() => suspendApp("prj_web", null, "https://pay.example/old"));
    calls = [];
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
    assert.deepEqual(calls, []);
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
    assert.deepEqual(calls.sort(), ["stopStack web", "stopStack web__pr-1"]);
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
    calls.splice(0);
    await staff(() => suspendApp("prj_web"));
    assert.equal(calls.length, 0);
    const r = await staff(() => reactivateApp("prj_web"));
    assert.deepEqual(r.failed, []);
    assert.equal(await status("prj_web"), "active");
    assert.ok(calls.includes("startStack web__pr-1"), calls.join());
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
    calls = [];
    await holdIfSuspended("dpl_x", "prj_web");
    assert.deepEqual(calls, ["stopStack web"]);
    assert.equal(await status("prj_web"), "idle");
    calls = [];
    await holdIfSuspended("dpl_y", "prj_other");
    assert.deepEqual(calls, [], "the team's other App is left alone");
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
    calls = [];
    assert.equal(await landed(), false);
    assert.deepEqual(calls, ["stopStack new"]);
    assert.equal(await status("prj_new"), "idle");
    calls = [];
    await staff(() => reactivateTeam(TEAM_A));
    assert.ok(!calls.includes("startStack new"), calls.join());
  });

  test("a Stop build that came too late leaves what went live, and says so", async () => {
    await stopDeploymentRun("dpl_first", "prj_new");
    assert.equal(await status("prj_new"), "idle");
    assert.equal(await landed(), true);
    assert.deepEqual(calls, []);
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
    offline = true;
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
    offline = false;
    assert.equal(await retryPendingStops(), 2);
    assert.equal(await status("prj_web"), "idle");
    const after = (await staff(() => listInstanceTeams())).find(
      (t) => t.id === TEAM_A,
    )!;
    assert.deepEqual(after.pendingStops, []);
  });

  test("the same for a whole team, and a reactivation in between wins", async () => {
    offline = true;
    await staff(() => suspendTeam(TEAM_A));
    offline = false;
    await staff(() => reactivateTeam(TEAM_A));
    calls.splice(0);
    assert.equal(await retryPendingStops(), 0);
    assert.ok(!calls.some((c) => c.startsWith("stopStack")), calls.join());

    offline = true;
    await staff(() => suspendTeam(TEAM_A));
    offline = false;
    assert.equal(await retryPendingStops(), 3);
    assert.equal(await status("prj_other"), "idle");
  });
});

describe("closing one App (DEP-279)", () => {
  test("suspends now, deletes it with its backups after the grace period; an unmarked team stays", async () => {
    await staff(() => setTeamClosureGraceDays(2));
    const at = await staff(() => closeApp("prj_web"));
    const days = (Date.parse(at) - Date.now()) / DAY;
    assert.ok(days > 1.99 && days <= 2, `closes in ${days} days`);
    assert.equal(await status("prj_web"), "idle", "closing suspends");
    await assert.rejects(
      staff(() => reactivateApp("prj_web")),
      refusal("apps.closing.cancelFirst"),
    );

    assert.equal(await runDueAppClosures(new Date()), 0, "not due yet");
    assert.equal(await runDueAppClosures(later(3)), 1);
    assert.deepEqual(await appIds(), ["prj_other"]);
    assert.deepEqual(deleted, ["deplo/team_a/app/t/r_web.gz"]);
    assert.equal((await db.select().from(backupRuns)).length, 0);

    await staff(() => closeApp("prj_other"));
    assert.equal(await runDueAppClosures(later(30)), 1);
    assert.deepEqual(await teamIds(), [TEAM_A, TEAM_B].sort());
  });

  test("hides the App from its team like a deleted one; staff still see it", async () => {
    const listed = async () =>
      (await as(USER_1, () => listApps())).map((a) => a.id).sort();
    await staff(() => closeApp("prj_web"));
    assert.deepEqual(await listed(), ["prj_other"]);
    assert.equal(await as(USER_1, () => getAppBySlug("web")), null);
    await assert.rejects(
      as(USER_1, () => requireAppCapability("prj_web", "view")),
      refusal("apps.notFound"),
    );
    const row = (await staff(() => listInstanceTeamApps(TEAM_A))).find(
      (a) => a.id === "prj_web",
    );
    assert.ok(row?.closesAt);

    await staff(() => cancelAppClosure("prj_web"));
    assert.deepEqual(await listed(), ["prj_other", "prj_web"]);
    assert.equal(
      await as(USER_1, () => hasAppCapability("prj_web", "view")),
      true,
    );
    assert.equal(
      await as(USER_1, () => hasAppCapability("prj_web", "deploy_apps")),
      false,
      "back as suspended",
    );
  });

  test("a cancelled closure deletes nothing and the App stays suspended", async () => {
    await staff(() => closeApp("prj_web"));
    await staff(() => cancelAppClosure("prj_web"));
    assert.equal(await runDueAppClosures(later(30)), 0);
    const [row] = await db
      .select({ s: appsTable.suspendedAt, at: appsTable.terminateAfter })
      .from(appsTable)
      .where(eq(appsTable.id, "prj_web"));
    assert.ok(row.s);
    assert.equal(row.at, null);
    await staff(() => reactivateApp("prj_web"));
  });

  test("a cancel landing after the sweep's list is caught by the row lock", async () => {
    await staff(() => closeApp("prj_web"));
    const { result, raced } = await racing(
      (target) =>
        target
          .update(appsTable)
          .set({ terminateAfter: null })
          .where(eq(appsTable.id, "prj_web")),
      () => runDueAppClosures(later(30)),
    );
    assert.ok(raced, "the list let it through");
    assert.equal(result, 0);
    assert.ok((await appIds()).includes("prj_web"));
    assert.deepEqual(deleted, [], "no backup removed");
    assert.equal((await db.select().from(backupRuns)).length, 1);
  });

  test("a keep landing after the sweep claimed the App is refused", async () => {
    await staff(() => closeApp("prj_web"));
    const { result } = await racing(
      (target) =>
        target
          .update(appsTable)
          .set({ deletingAt: nowIso() })
          .where(eq(appsTable.id, "prj_web")),
      () =>
        staff(() => cancelAppClosure("prj_web")).then(
          () => null,
          (e: unknown) => e,
        ),
    );
    assert.ok(result && refusal("apps.beingDeleted")(result), "refused");
    const [row] = await db
      .select({ at: appsTable.terminateAfter })
      .from(appsTable)
      .where(eq(appsTable.id, "prj_web"));
    assert.ok(row.at, "still closing");
  });

  test("a destination that always refuses leaves its backups behind, said to staff; the App goes anyway (operator, 2026-12-25)", async (t) => {
    const warn = t.mock.method(console, "warn", () => {});
    await staff(() => closeApp("prj_web"));
    refuseDeletes = true;
    assert.equal(await runDueAppClosures(later(30)), 1);
    await __settleAlertsForTest();
    assert.deepEqual(await appIds(), ["prj_other"]);
    assert.deepEqual(deleted, []);
    const said = warn.mock.calls.map((c) => String(c.arguments[0]));
    assert.ok(
      said.some(
        (m) =>
          m.startsWith(
            "[app-closure] Could not remove a deleted App's backups",
          ) &&
          m.includes("AccessDenied") &&
          m.includes("deplo/team_a/app/prj_web/"),
      ),
      said.join("\n"),
    );
  });

  test("the lifecycle sweep lands it, and does nothing while this Deplo is frozen", async () => {
    await staff(() => closeApp("prj_web"));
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
    await runLifecycleSweep(later(30));
    assert.ok((await appIds()).includes("prj_web"));
    await db.delete(deploMoves);
    invalidateFrozen();
    await runLifecycleSweep(later(30));
    assert.deepEqual(await appIds(), ["prj_other"]);
  });

  test("an App closed before this Deplo was copied is held with its backup files; cancelled and closed again, it goes", async () => {
    const held = async () =>
      (await staff(() => listInstanceTeamApps(TEAM_A))).map((a) => [
        a.id,
        a.closureHeld,
      ]);
    await staff(() => closeApp("prj_web"));
    const now = nowIso();
    await db.insert(deploMoves).values({
      id: "dmove_old",
      side: "source",
      state: "done",
      startedBy: "test",
      finishedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    await new Promise((r) => setTimeout(r, 5));
    await staff(() => closeApp("prj_other"));
    assert.deepEqual((await held()).sort(), [
      ["prj_other", false],
      ["prj_web", true],
    ]);
    assert.equal(await runDueAppClosures(later(30)), 1);
    assert.deepEqual(await appIds(), ["prj_web"]);
    assert.deepEqual(deleted, []);

    await staff(() => cancelAppClosure("prj_web"));
    const [web] = await db
      .select({ since: appsTable.closingSince })
      .from(appsTable);
    assert.equal(web!.since, null);
    await staff(() => closeApp("prj_web"));
    assert.equal(await runDueAppClosures(later(30)), 1);
    assert.deepEqual(await appIds(), []);
  });

  test("an App closing with no decision date is held only on a copied Deplo", async () => {
    await staff(() => closeApp("prj_web"));
    await db.update(appsTable).set({ closingSince: null });
    const now = nowIso();
    await db.insert(deploMoves).values({
      id: "dmove_old",
      side: "source",
      state: "done",
      startedBy: "test",
      finishedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    assert.equal(await runDueAppClosures(later(30)), 0);
    await db.delete(deploMoves);
    assert.equal(await runDueAppClosures(later(30)), 1);
  });

  test("staff cannot close the last App of the only team they are in", async () => {
    await staff(() => setTeamDeleteWhenEmpty(TEAM_B, true));
    await seedApp(db, { id: "prj_b", slug: "b", teamId: TEAM_B });
    await assert.rejects(
      staff(() => closeApp("prj_b")),
      refusal("teams.closing.onlyTeam"),
    );
    const [app] = await db
      .select({ s: appsTable.suspendedAt })
      .from(appsTable)
      .where(eq(appsTable.id, "prj_b"));
    assert.equal(app.s, null, "nothing was stopped");
    // One App of two empties nothing.
    await seedApp(db, { id: "prj_b2", slug: "b2", teamId: TEAM_B });
    await staff(() => closeApp("prj_b"));
  });
});

test("an App born while its team was about to close keeps the team", async () => {
  await staff(() => setTeamDeleteWhenEmpty(TEAM_B, true));
  await seedApp(db, { id: "prj_b", slug: "b", teamId: TEAM_B });
  let born: Promise<void> | undefined;
  await scheduleAppClosure("prj_b", {
    actor: "x",
    graceDays: 0,
    // Queued while the App's closure holds the team's lock, so ahead of the team's own.
    onSaved: () => {
      born = withKeyedLock(lifecycleLock(TEAM_B), async () => {
        await new Promise((r) => setTimeout(r, 150));
        await seedApp(db, { id: "prj_new", slug: "new", teamId: TEAM_B });
      });
    },
  });
  await born;
  const [team] = await db
    .select({ at: teamsTable.terminateAfter })
    .from(teamsTable)
    .where(eq(teamsTable.id, TEAM_B));
  assert.equal(team.at, null);
});

test("the last live App closed at once leaves the closing ones their days", async () => {
  await staff(() => setTeamDeleteWhenEmpty(TEAM_A, true));
  const kept = await scheduleAppClosure("prj_web", { actor: "x" });
  await scheduleAppClosure("prj_other", { actor: "x", graceDays: 0 });
  await runLifecycleSweep(later(1));
  assert.deepEqual(await appIds(), ["prj_web"]);
  const [team] = await db
    .select({ at: teamsTable.terminateAfter })
    .from(teamsTable)
    .where(eq(teamsTable.id, TEAM_A));
  assert.equal(team.at, kept);
});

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
    await staff(() => setTeamDeleteWhenEmpty(TEAM_A, true));
    await staff(() => closeApp("prj_web"));
    await staff(() => closeApp("prj_other"));
  };

  test("only an instance admin marks it, never the team itself", async () => {
    await assert.rejects(
      as(USER_1, () => setTeamDeleteWhenEmpty(TEAM_A, true)),
    );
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
    await staff(() => setTeamDeleteWhenEmpty(TEAM_A, true));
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
    await staff(() => setTeamDeleteWhenEmpty(TEAM_A, true));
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
    calls.splice(0);
    await staff(() => cancelAppClosure("prj_web"));
    assert.deepEqual(await before(), { ...suspended, at: null });
    assert.deepEqual(calls, [], "nothing restarts");
    await assert.rejects(
      as(USER_1, () => requireAppCapability("prj_web", "deploy_apps")),
      refusal("teams.suspended.readOnly"),
    );
  });

  test("an App created while the empty team goes keeps the team, caught by the row lock", async () => {
    await staff(() => setTeamDeleteWhenEmpty(TEAM_A, true));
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
    await staff(() => setTeamDeleteWhenEmpty(TEAM_A, true));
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
    await staff(() => setTeamDeleteWhenEmpty(TEAM_A, true));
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
    await staff(() => setTeamDeleteWhenEmpty(TEAM_A, true));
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
    await staff(() => setTeamDeleteWhenEmpty(TEAM_A, true));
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
    await staff(() => setTeamDeleteWhenEmpty(TEAM_B, true));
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
