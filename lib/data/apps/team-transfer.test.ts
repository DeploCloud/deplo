import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { and, eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { runWithIdentity } from "../../auth/request-context";
import { seedIdentity, TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import {
  seedServer,
  seedApp,
  seedDeployment,
  seedPreview,
  SERVER_1,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";
import {
  seedS3,
  seedBackup,
  seedDatabase,
  seedRun,
} from "../backup-test-helpers";
import {
  memberships as membershipsTable,
  membershipCapabilities as membershipCapabilitiesTable,
} from "../../db/schema/control-plane/access-control";
import { activities as activitiesTable } from "../../db/schema/control-plane/activity";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import {
  backups as backupsTable,
  backupRuns as backupRunsTable,
} from "../../db/schema/control-plane/backups";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { deployments as deploymentsTable } from "../../db/schema/control-plane/deployments";
import { teamAppOrder } from "../../db/schema/control-plane/display-order";
import {
  envVars as envVarsTable,
  sharedEnvVarApps as sharedEnvVarAppsTable,
  sharedEnvVars as sharedEnvVarsTable,
} from "../../db/schema/control-plane/env-vars";
import { workloadTransfers } from "../../db/schema/control-plane/network";
import {
  suspensionRunning,
  teams as teamsTable,
} from "../../db/schema/control-plane/identity";
import {
  githubApps as githubAppsTable,
  githubInstallation as githubInstallationTable,
} from "../../db/schema/control-plane/integrations";
import {
  servers as serversTable,
  serverTeams as serverTeamsTable,
} from "../../db/schema/control-plane/servers";
import { encryptSecret } from "../../crypto";
import { createFolder } from "../folders";
import { appTransferInfo, transferAppToTeam } from "./team-transfer";
import type { Capability } from "../../types/identity";

let db: TestDb;
let pg: PGlite;

const T0 = "2026-01-01T00:00:00.000Z";
const APP = "prj_app";

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

const asUser = <T>(userId: string, fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId, teamId: TEAM_A }, fn);
const asOwner = <T>(fn: () => Promise<T>): Promise<T> => asUser(USER_1, fn);

async function joinTeam(
  userId: string,
  teamId: string,
  capabilities: Capability[],
): Promise<void> {
  const id = `mem_${userId}_${teamId}`;
  await db
    .insert(membershipsTable)
    .values({ id, userId, teamId, role: "member", createdAt: T0 });
  if (capabilities.length > 0)
    await db
      .insert(membershipCapabilitiesTable)
      .values(
        capabilities.map((capability) => ({ membershipId: id, capability })),
      );
}

async function seedGithub(
  teamId: string,
  accountLogin: string,
  ids: { app: string; install: string; numeric: number },
): Promise<string> {
  await db.insert(githubAppsTable).values({
    id: ids.app,
    teamId,
    appId: ids.numeric,
    slug: ids.app,
    name: ids.app,
    clientId: "cid",
    clientSecretEnc: "x",
    webhookSecretEnc: "x",
    privateKeyEnc: "x",
    htmlUrl: "https://github.com/apps/x",
    createdAt: T0,
  });
  await db.insert(githubInstallationTable).values({
    id: ids.install,
    appId: ids.app,
    installationId: ids.numeric,
    accountLogin,
    accountType: "Organization",
    avatarUrl: "https://x",
    createdAt: T0,
  });
  return ids.install;
}

const appRow = async () =>
  (
    await db
      .select({
        teamId: appsTable.teamId,
        folderId: appsTable.folderId,
        autoDeploy: appsTable.autoDeploy,
        repoInstallationId: appsTable.repoInstallationId,
      })
      .from(appsTable)
      .where(eq(appsTable.id, APP))
      .limit(1)
  )[0];

beforeEach(async () => {
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table workload_transfers, activities, backup_runs, backups, backup_destination restart identity cascade;
    truncate table github_installation, github_apps restart identity cascade;
    truncate table registration_links, membership_capabilities, memberships, users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      {
        id: "user_2",
        teamId: TEAM_A,
        capabilities: ["view", "move_apps", "create_apps"],
      },
    ],
  });
  await seedServer(db);
  await seedApp(db, { id: APP, teamId: TEAM_A });
});

test("transfers the app, and severs every tie to the team it came from", async () => {
  await joinTeam(USER_1, TEAM_B, [
    "view",
    "move_apps",
    "create_apps",
    "manage_env",
  ]);
  const dest = await seedS3(db, { id: "s3_1", teamId: TEAM_A });
  await seedBackup(db, {
    id: "bkp_1",
    teamId: TEAM_A,
    targetKind: "app",
    appId: APP,
    destinationId: dest,
  });
  await db.insert(sharedEnvVarsTable).values({
    id: "svar_1",
    teamId: TEAM_A,
    key: "SHARED",
    valueEnc: "x",
    type: "plain",
    createdAt: T0,
    updatedAt: T0,
  });
  await db
    .insert(sharedEnvVarAppsTable)
    .values({ varId: "svar_1", appId: APP });
  await db
    .insert(teamAppOrder)
    .values({ teamId: TEAM_A, appId: APP, position: 0 });
  await db.insert(activitiesTable).values({
    id: "act_1",
    teamId: TEAM_A,
    type: "app",
    message: "Deployed",
    actor: USER_1,
    appId: APP,
    createdAt: T0,
  });

  await asOwner(async () => {
    const {
      appGrants: agTable,
      teamRoles: trTable,
      teamRoleScopeApps: trsTable,
    } = await import("../../db/schema/control-plane/access-control");
    await db
      .insert(agTable)
      .values({ appId: APP, userId: USER_1, capability: "manage_env" });
    await db.insert(trTable).values({
      id: "role_src",
      teamId: TEAM_A,
      builtinKey: null,
      name: "Src",
      description: null,
      requireTwoFactor: false,
      scoped: true,
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    await db.insert(trsTable).values({ roleId: "role_src", appId: APP });
    const { cronJobs: cronTable } =
      await import("../../db/schema/control-plane/crons");
    const { apiTokens: tokTable, apiTokenApps: tokAppsTable } =
      await import("../../db/schema/control-plane/api-tokens");
    await db.insert(tokTable).values({
      id: "tok_src",
      userId: USER_1,
      name: "src",
      prefix: "deplo_srcxx",
      tokenHash: "h",
      instanceAdmin: false,
      scoped: true,
      expiresAt: null,
      lastUsedAt: null,
      createdAt: T0,
    });
    await db.insert(tokAppsTable).values({ tokenId: "tok_src", appId: APP });
    await db.insert(cronTable).values({
      id: "cron_1",
      teamId: TEAM_A,
      targetKind: "app",
      appId: APP,
      name: "nightly",
      schedule: "0 3 * * *",
      command: "echo hi",
      createdAt: T0,
      updatedAt: T0,
    });

    const folder = await createFolder("Marketing");
    await db
      .update(appsTable)
      .set({ folderId: folder.id })
      .where(eq(appsTable.id, APP));
    await transferAppToTeam(APP, TEAM_B);
  });

  const row = await appRow();
  assert.equal(
    row.teamId,
    TEAM_B,
    "the app now belongs to the destination team",
  );
  assert.equal(row.folderId, null, "it left the source team's folder");
  const { appGrants, teamRoleScopeApps } =
    await import("../../db/schema/control-plane/access-control");
  const { cronJobs } = await import("../../db/schema/control-plane/crons");
  const { apiTokenApps } =
    await import("../../db/schema/control-plane/api-tokens");
  assert.equal(
    (await db.select().from(appGrants).where(eq(appGrants.appId, APP))).length,
    0,
    "a per-app grant travelled with the app",
  );
  assert.equal(
    (
      await db
        .select()
        .from(teamRoleScopeApps)
        .where(eq(teamRoleScopeApps.appId, APP))
    ).length,
    0,
    "a role scope row travelled with the app",
  );
  assert.equal(
    (await db.select().from(backupsTable).where(eq(backupsTable.appId, APP)))
      .length,
    0,
    "backup schedules pointing at the source team's storage are gone",
  );
  assert.equal(
    (await db.select().from(cronJobs).where(eq(cronJobs.appId, APP))).length,
    0,
    "cron jobs do not travel - a surviving one would run the source team's command in the destination container",
  );
  assert.equal(
    (await db.select().from(apiTokenApps).where(eq(apiTokenApps.appId, APP)))
      .length,
    0,
    "a source-team token's scope row does not follow the app into the destination team",
  );
  assert.equal(
    (
      await db
        .select()
        .from(sharedEnvVarAppsTable)
        .where(eq(sharedEnvVarAppsTable.appId, APP))
    ).length,
    0,
    "shared-variable links do not travel",
  );
  assert.equal(
    (await db.select().from(teamAppOrder).where(eq(teamAppOrder.appId, APP)))
      .length,
    0,
    "the source team's display order no longer lists it",
  );
  const oldActivity = (
    await db
      .select({ appId: activitiesTable.appId, teamId: activitiesTable.teamId })
      .from(activitiesTable)
      .where(eq(activitiesTable.id, "act_1"))
  )[0];
  assert.equal(
    oldActivity.teamId,
    TEAM_A,
    "history stays with the source team",
  );
  assert.equal(oldActivity.appId, null, "but stops pointing at the app");
  const received = await db
    .select({ message: activitiesTable.message })
    .from(activitiesTable)
    .where(eq(activitiesTable.teamId, TEAM_B));
  assert.ok(
    received.some((a) => /^Received /.test(a.message)),
    "the destination team is told it received the app",
  );
});

test("a transfer keeps when the app changed team", async () => {
  await joinTeam(USER_1, TEAM_B, ["create_apps", "move_apps", "manage_env"]);
  const before = Date.now();
  await asOwner(() => transferAppToTeam(APP, TEAM_B));
  const [row] = await db.select().from(workloadTransfers);
  assert.deepEqual(
    [row!.kind, row!.workloadId, row!.fromTeamId, row!.toTeamId],
    ["app", APP, TEAM_A, TEAM_B],
  );
  assert.ok(Date.parse(row!.at) >= before - 1000);
});

test("a build still going is stopped first, or it would land on the old team's network", async () => {
  await joinTeam(USER_1, TEAM_B, [
    "view",
    "move_apps",
    "create_apps",
    "manage_env",
  ]);
  await seedDeployment(db, { id: "dpl_1", appId: APP, status: "building" });
  await asOwner(() => transferAppToTeam(APP, TEAM_B));
  const [dep] = await db.select().from(deploymentsTable);
  assert.equal(dep.status, "canceled");
  assert.equal((await appRow()).teamId, TEAM_B);
});

test("a start a reactivation still owes goes with the app and its previews", async () => {
  await joinTeam(USER_1, TEAM_B, [
    "view",
    "move_apps",
    "create_apps",
    "manage_env",
  ]);
  await seedPreview(db, { id: "pv_1", appId: APP, prNumber: 1 });
  await db.insert(suspensionRunning).values([
    { kind: "app", id: APP, teamId: TEAM_A },
    { kind: "preview", id: "pv_1", teamId: TEAM_A },
    { kind: "app", id: "prj_other", teamId: TEAM_A },
  ]);
  await asOwner(() => transferAppToTeam(APP, TEAM_B));
  const rows = await db.select().from(suspensionRunning);
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.id, r.teamId])), {
    [APP]: TEAM_B,
    pv_1: TEAM_B,
    prj_other: TEAM_A,
  });
});

test("refuses a team the caller doesn't belong to, or can't deploy in", async () => {
  await asOwner(async () => {
    await assert.rejects(
      transferAppToTeam(APP, TEAM_B),
      /not a member of that team/i,
    );
  });
  await joinTeam(USER_1, TEAM_B, ["view"]);
  await asOwner(async () => {
    await assert.rejects(
      transferAppToTeam(APP, TEAM_B),
      /permission to manage apps in that team/i,
    );
  });
});

test("refuses a caller who may deploy here but not read the variables", async () => {
  await joinTeam("user_2", TEAM_B, [
    "view",
    "move_apps",
    "create_apps",
    "manage_env",
  ]);
  await asUser("user_2", async () => {
    await assert.rejects(transferAppToTeam(APP, TEAM_B), /permission/i);
  });
  assert.equal((await appRow()).teamId, TEAM_A);
});

test("refuses to strand the app on a server the destination team can't target", async () => {
  await joinTeam(USER_1, TEAM_B, [
    "view",
    "move_apps",
    "create_apps",
    "manage_env",
  ]);
  await db
    .update(serversTable)
    .set({ allTeams: false })
    .where(eq(serversTable.id, SERVER_1));
  await db
    .insert(serverTeamsTable)
    .values({ serverId: SERVER_1, teamId: TEAM_A });

  await asOwner(async () => {
    const info = await appTransferInfo(APP);
    assert.equal(info.targets.length, 1);
    assert.equal(info.targets[0].serverAvailable, false);
    await assert.rejects(
      transferAppToTeam(APP, TEAM_B),
      /can't use the server/i,
    );
  });
  assert.equal((await appRow()).teamId, TEAM_A);

  await db
    .insert(serverTeamsTable)
    .values({ serverId: SERVER_1, teamId: TEAM_B });
  await asOwner(() => transferAppToTeam(APP, TEAM_B));
  assert.equal((await appRow()).teamId, TEAM_B);
});

test("a foreign app id is not found, and its team is never touched", async () => {
  await db.insert(teamsTable).values({
    id: "team_c",
    name: "gamma",
    slug: "gamma",
    plan: "pro",
    founderUserId: null,
    createdAt: T0,
  });
  await seedApp(db, { id: "prj_other", teamId: TEAM_B, slug: "other" });
  await joinTeam(USER_1, TEAM_B, [
    "view",
    "move_apps",
    "create_apps",
    "manage_env",
  ]);
  await asOwner(async () => {
    await assert.rejects(
      transferAppToTeam("prj_other", TEAM_B),
      /App not found/i,
    );
  });
});

test("the GitHub connection is dropped unless the destination owns one on that account", async () => {
  await joinTeam(USER_1, TEAM_B, [
    "view",
    "move_apps",
    "create_apps",
    "manage_env",
  ]);
  const sourceInstall = await seedGithub(TEAM_A, "acme", {
    app: "gha_a",
    install: "ghi_a",
    numeric: 111,
  });
  await db
    .update(appsTable)
    .set({ repoRepo: "acme/site", repoInstallationId: sourceInstall })
    .where(eq(appsTable.id, APP));

  await asOwner(async () => {
    const info = await appTransferInfo(APP);
    assert.equal(info.githubConnected, true);
    assert.equal(
      info.targets[0].githubFollows,
      false,
      "the destination has no GitHub App on that account yet",
    );
    await transferAppToTeam(APP, TEAM_B);
  });
  const dropped = await appRow();
  assert.equal(
    dropped.repoInstallationId,
    null,
    "the source team's credential does not travel",
  );
  assert.equal(
    dropped.autoDeploy,
    false,
    "auto-deploy can no longer fire, so it is turned off",
  );
});

test("the GitHub connection follows when the destination has its own installation", async () => {
  await joinTeam(USER_1, TEAM_B, [
    "view",
    "move_apps",
    "create_apps",
    "manage_env",
  ]);
  const sourceInstall = await seedGithub(TEAM_A, "acme", {
    app: "gha_a",
    install: "ghi_a",
    numeric: 111,
  });
  const destInstall = await seedGithub(TEAM_B, "Acme", {
    app: "gha_b",
    install: "ghi_b",
    numeric: 222,
  });
  await db
    .update(appsTable)
    .set({ repoRepo: "acme/site", repoInstallationId: sourceInstall })
    .where(eq(appsTable.id, APP));

  await asOwner(async () => {
    assert.equal((await appTransferInfo(APP)).targets[0].githubFollows, true);
    await transferAppToTeam(APP, TEAM_B);
  });
  const row = await appRow();
  assert.equal(
    row.repoInstallationId,
    destInstall,
    "it re-points at the destination team's own installation, matched case-insensitively",
  );
  assert.equal(row.autoDeploy, true, "auto-deploy keeps working");
});

test("appTransferInfo offers only the viewer's OTHER teams that can deploy", async () => {
  await db.insert(teamsTable).values({
    id: "team_c",
    name: "gamma",
    slug: "gamma",
    plan: "pro",
    founderUserId: null,
    createdAt: T0,
  });
  await joinTeam(USER_1, TEAM_B, ["view", "move_apps", "create_apps"]);
  await joinTeam(USER_1, "team_c", ["view"]);

  await asOwner(async () => {
    const info = await appTransferInfo(APP);
    assert.deepEqual(
      info.targets.map((t) => t.id),
      [TEAM_B],
      "the active team, and a team without deploy, are not offered",
    );
    assert.equal(info.homeLabel, null);
    assert.equal(info.sharedVarCount, 0);
    assert.equal(info.backupCount, 0);
    assert.equal(info.githubConnected, false);
    assert.equal(
      info.targets[0].githubFollows,
      true,
      "an app with no GitHub connection has nothing to lose",
    );
  });
});

test("a scoped API token can't move an app into a team outside its scope", async () => {
  await joinTeam(USER_1, TEAM_B, [
    "view",
    "move_apps",
    "create_apps",
    "manage_env",
  ]);
  await seedApp(db, { id: "prj_app2", teamId: TEAM_A });
  await seedApp(db, { id: "prj_app3", teamId: TEAM_A });

  const tokenCaps: Capability[] = [
    "view",
    "move_apps",
    "create_apps",
    "manage_env",
  ];
  const scopeFor = (teamIds: string[]) => ({
    teamIds,
    wholeTeamIds: teamIds,
    projectIds: [],
    folderIds: [],
    appIds: [],
    appProjectIds: [],
  });
  const asToken = <T>(
    scopeTeamIds: string[],
    fn: () => Promise<T>,
  ): Promise<T> =>
    runWithIdentity(
      {
        userId: USER_1,
        teamId: TEAM_A,
        token: {
          id: "tok_1",
          capabilities: tokenCaps,
          instanceAdmin: false,
          scope: scopeFor(scopeTeamIds),
        },
      },
      fn,
    );

  await asToken([TEAM_A], async () => {
    await assert.rejects(
      transferAppToTeam(APP, TEAM_B),
      /can't move apps into that team/i,
    );
  });
  assert.equal(
    (await appRow()).teamId,
    TEAM_A,
    "the out-of-scope move was blocked",
  );

  await asOwner(() => transferAppToTeam("prj_app2", TEAM_B));
  assert.equal(
    (
      await db
        .select({ teamId: appsTable.teamId })
        .from(appsTable)
        .where(eq(appsTable.id, "prj_app2"))
    )[0].teamId,
    TEAM_B,
    "a cookie session still moves an app",
  );

  await asToken([TEAM_A, TEAM_B], () => transferAppToTeam("prj_app3", TEAM_B));
  assert.equal(
    (
      await db
        .select({ teamId: appsTable.teamId })
        .from(appsTable)
        .where(eq(appsTable.id, "prj_app3"))
    )[0].teamId,
    TEAM_B,
    "an in-scope token still moves an app",
  );
});

test("an App back in the team it left has its old backups again, and only that team's", async () => {
  await joinTeam(USER_1, TEAM_B, [
    "view",
    "move_apps",
    "create_apps",
    "manage_env",
  ]);
  await seedS3(db, { id: "s3_a", teamId: TEAM_A });
  await seedS3(db, { id: "s3_b", teamId: TEAM_B });
  await seedBackup(db, {
    id: "bkp_a",
    targetKind: "app",
    appId: APP,
    destinationId: "s3_a",
  });
  await seedRun(db, {
    id: "run_a",
    backupId: "bkp_a",
    targetKind: "app",
    appId: APP,
    destinationId: "s3_a",
  });
  await seedRun(db, {
    id: "run_manual",
    targetKind: "app",
    appId: APP,
    destinationId: "s3_a",
  });
  await asOwner(() => transferAppToTeam(APP, TEAM_B));
  await seedRun(db, {
    id: "run_b",
    teamId: TEAM_B,
    targetKind: "app",
    appId: APP,
    destinationId: "s3_b",
  });
  await runWithIdentity({ userId: USER_1, teamId: TEAM_B }, () =>
    transferAppToTeam(APP, TEAM_A),
  );
  const runs = await db.select().from(backupRunsTable);
  assert.equal(runs.find((r) => r.id === "run_a")?.appId, APP);
  assert.equal(runs.find((r) => r.id === "run_b")?.appId, null);
  assert.deepEqual(
    runs.filter((r) => r.scheduleGoneAt).map((r) => r.id),
    ["run_a"],
    "a scheduled run never counts as a manual one, which the next would prune",
  );
});

test("the destination has to be reached WHOLLY - not through one project, not as a limited member", async () => {
  const caps: Capability[] = ["view", "move_apps", "create_apps", "manage_env"];
  await joinTeam(USER_1, TEAM_B, caps);
  await runWithIdentity(
    {
      userId: USER_1,
      teamId: TEAM_A,
      token: {
        id: "tok_1",
        capabilities: caps,
        instanceAdmin: false,
        scope: {
          teamIds: [TEAM_A, TEAM_B],
          wholeTeamIds: [TEAM_A],
          projectIds: ["prc_b"],
          folderIds: [],
          appIds: [],
          appProjectIds: [],
        },
      },
    },
    async () => {
      await assert.rejects(
        transferAppToTeam(APP, TEAM_B),
        /can't move apps into that team/i,
      );
    },
  );
  await db
    .update(membershipsTable)
    .set({ granular: true })
    .where(
      and(
        eq(membershipsTable.userId, USER_1),
        eq(membershipsTable.teamId, TEAM_B),
      ),
    );
  await asOwner(async () => {
    await assert.rejects(
      transferAppToTeam(APP, TEAM_B),
      /permission to manage apps in that team/i,
    );
  });
  assert.equal((await appRow()).teamId, TEAM_A, "nothing moved");
});

test("a transfer into the app's own team is refused", async () => {
  await asOwner(async () => {
    await assert.rejects(
      transferAppToTeam(APP, TEAM_A),
      /already in this team/i,
    );
  });
});

test("only the app's own team may transfer it", async () => {
  await joinTeam(USER_1, TEAM_B, [
    "view",
    "move_apps",
    "create_apps",
    "manage_env",
  ]);
  await asOwner(() => transferAppToTeam(APP, TEAM_B));
  await asOwner(async () => {
    await assert.rejects(appTransferInfo(APP), /App not found/i);
    await assert.rejects(transferAppToTeam(APP, TEAM_B), /App not found/i);
  });
  const still = await db
    .select({ teamId: appsTable.teamId })
    .from(appsTable)
    .where(and(eq(appsTable.id, APP), eq(appsTable.teamId, TEAM_B)));
  assert.equal(still.length, 1);
});

test("appTransferInfo names what the move costs beyond the app itself", async () => {
  await joinTeam(USER_1, TEAM_B, ["view", "move_apps", "manage_env"]);
  const { seedDatabase } = await import("../backup-test-helpers");
  const { encryptSecret } = await import("../../crypto");
  const { envVars } = await import("../../db/schema/control-plane/env-vars");
  const { cronJobs } = await import("../../db/schema/control-plane/crons");
  const { appGrants, teamRoles, teamRoleScopeApps } =
    await import("../../db/schema/control-plane/access-control");
  const { apiTokens, apiTokenApps } =
    await import("../../db/schema/control-plane/api-tokens");
  await seedDatabase(db, { id: "db_shop", name: "shop" });
  await seedDatabase(db, { id: "db_cache", name: "cache" });
  await db.insert(envVars).values({
    id: "env_1",
    appId: APP,
    key: "DATABASE_URL",
    valueEnc: encryptSecret("postgres://app:pw@db-shop:5432/shop"),
    type: "secret",
    createdAt: T0,
    updatedAt: T0,
  });
  await db.insert(cronJobs).values({
    id: "cron_1",
    teamId: TEAM_A,
    targetKind: "app",
    appId: APP,
    name: "nightly",
    schedule: "0 3 * * *",
    command: "echo hi",
    createdAt: T0,
    updatedAt: T0,
  });
  await db
    .insert(appGrants)
    .values({ appId: APP, userId: "user_2", capability: "deploy_apps" });
  await db.insert(teamRoles).values({
    id: "role_one",
    teamId: TEAM_A,
    builtinKey: null,
    name: "One app",
    description: null,
    requireTwoFactor: false,
    scoped: true,
    createdAt: T0,
  });
  await db.insert(teamRoleScopeApps).values({ roleId: "role_one", appId: APP });
  await db
    .update(membershipsTable)
    .set({ roleId: "role_one" })
    .where(
      and(
        eq(membershipsTable.userId, "user_2"),
        eq(membershipsTable.teamId, TEAM_A),
      ),
    );
  await db.insert(apiTokens).values({
    id: "tok_1",
    userId: USER_1,
    name: "ci",
    prefix: "deplo_cixxx",
    tokenHash: "h",
    instanceAdmin: false,
    scoped: true,
    expiresAt: null,
    lastUsedAt: null,
    createdAt: T0,
  });
  await db.insert(apiTokenApps).values({ tokenId: "tok_1", appId: APP });

  const info = await asOwner(() => appTransferInfo(APP));
  assert.deepEqual(info.databasesLost, ["shop"], "only the database it names");
  assert.equal(info.cronCount, 1);
  assert.equal(
    info.peopleLosingAccess,
    1,
    "a grant and a scoped role, one person",
  );
  assert.equal(info.tokensLosingAccess, 1);
});

async function useDatabase(appId: string, databaseId: string, host: string) {
  await db.insert(envVarsTable).values({
    id: `env_${appId}_${databaseId}`,
    appId,
    key: "DATABASE_URL",
    valueEnc: encryptSecret(`postgres://u:p@${host}:5432/x`),
    type: "secret",
    databaseId,
    createdAt: T0,
    updatedAt: T0,
  });
}

const databaseTeam = async (id: string) =>
  (
    await db
      .select({ teamId: databasesTable.teamId })
      .from(databasesTable)
      .where(eq(databasesTable.id, id))
  )[0]?.teamId;

test("the app takes its database along when asked, in one go", async () => {
  await joinTeam(USER_1, TEAM_B, [
    "view",
    "move_apps",
    "manage_env",
    "move_databases",
  ]);
  await seedDatabase(db, { id: "db_shop", name: "shop", status: "stopped" });
  await seedApp(db, { id: "prj_admin", teamId: TEAM_A });
  await useDatabase(APP, "db_shop", "db-shop");
  await useDatabase("prj_admin", "db_shop", "db-shop");

  await asOwner(async () => {
    const [offered] = (await appTransferInfo(APP)).databases;
    assert.equal(offered?.id, "db_shop");
    assert.deepEqual(offered?.alsoUsedBy, ["prj_admin"]);
    assert.deepEqual(
      offered?.transfer?.targets.map((x) => x.id),
      [TEAM_B],
    );
    await transferAppToTeam(APP, TEAM_B, ["db_shop"]);
  });
  assert.equal((await appRow())?.teamId, TEAM_B);
  assert.equal(await databaseTeam("db_shop"), TEAM_B);
});

test("a database that cannot go keeps the app here too", async () => {
  await joinTeam(USER_1, TEAM_B, [
    "view",
    "move_apps",
    "manage_env",
    "move_databases",
  ]);
  await seedDatabase(db, { id: "db_shop", name: "shop", status: "stopped" });
  await seedDatabase(db, {
    id: "db_theirs",
    name: "shop",
    teamId: TEAM_B,
  });
  await asOwner(() =>
    assert.rejects(
      transferAppToTeam(APP, TEAM_B, ["db_shop"]),
      /already has a database named "shop"/,
    ),
  );
  assert.equal((await appRow())?.teamId, TEAM_A);
  assert.equal(await databaseTeam("db_shop"), TEAM_A);
});

test("a database is offered only to someone who may move it", async () => {
  await joinTeam("user_2", TEAM_B, ["view", "move_apps"]);
  await seedDatabase(db, { id: "db_shop", name: "shop", status: "stopped" });
  await useDatabase(APP, "db_shop", "db-shop");
  await asUser("user_2", async () => {
    const [offered] = (await appTransferInfo(APP)).databases;
    assert.equal(offered?.transfer, null);
    assert.deepEqual(offered?.alsoUsedBy, []);
  });
});

test("a build server the new team cannot use is left behind, or every build would fail", async () => {
  await joinTeam(USER_1, TEAM_B, [
    "view",
    "move_apps",
    "create_apps",
    "manage_env",
  ]);
  await seedServer(db, "srv_build");
  await db
    .update(serversTable)
    .set({ allTeams: false })
    .where(eq(serversTable.id, "srv_build"));
  await db
    .insert(serverTeamsTable)
    .values({ serverId: "srv_build", teamId: TEAM_A });
  await db
    .update(appsTable)
    .set({ buildServerId: "srv_build" })
    .where(eq(appsTable.id, APP));

  await asOwner(() => transferAppToTeam(APP, TEAM_B));
  const [row] = await db
    .select({ teamId: appsTable.teamId, build: appsTable.buildServerId })
    .from(appsTable)
    .where(eq(appsTable.id, APP));
  assert.deepEqual(row, { teamId: TEAM_B, build: null });
});
