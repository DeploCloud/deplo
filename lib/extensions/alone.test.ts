import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, truncateAll, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import {
  runWithIdentity,
  type RequestIdentity,
  type TokenScope,
} from "../auth/request-context";
import { activities } from "../db/schema/control-plane/activity";
import { deployments } from "../db/schema/control-plane/deployments";
import { domains } from "../db/schema/control-plane/domains";
import { envVars } from "../db/schema/control-plane/env-vars";
import { folders } from "../db/schema/control-plane/projects";
import { servers, serverTeams } from "../db/schema/control-plane/servers";
import {
  seedIdentity,
  TEAM_A,
  TEAM_B,
  USER_1,
} from "../data/identity-test-helpers";
import { seedApp, seedServer, SERVER_1 } from "../data/app-graph-test-helpers";
import {
  seedBackup,
  seedDatabase,
  seedDestination,
  seedRun,
} from "../data/backup-test-helpers";
import { UserError } from "../i18n/user-error";
import type { Capability } from "../types/identity";
import {
  requireAppCapability,
  requireNodeCapability,
} from "../data/node-access";
import { EXTENSION_ACTIONS } from "./catalog";
import { getAppBySlug, listApps } from "../data/apps/listing";
import { listDomains } from "../data/domains/crud";
import { listEnv } from "../data/env";
import {
  getConnectionString,
  getDatabase,
  listDatabases,
} from "../data/databases/rows";
import { listBackups } from "../data/backups/schedules";
import { listBackupRuns } from "../data/backups/run-listing";
import { resolveLogsTarget, execInContainer } from "../data/console";
import { resolveDatabaseLogsTarget } from "../data/databases/console";
import {
  getAppMetrics,
  getDatabaseMetrics,
} from "../data/monitoring/containers";
import { listActivity } from "../data/activity";
import { getTeam } from "../data/teams";
import { listMembers } from "../data/members/roster";
import { getServer, listServers } from "../data/servers/roster";
import { redeploy } from "../data/deployments/stack-actions";

const VIEWER = "user_viewer";
const USER_B = "user_b";
const APP_1 = "prj_one";
const APP_2 = "prj_two";
const APP_F = "prj_in_folder";
const APP_B = "prj_beta";
const DB_A = "db_alpha";
const DB_B = "db_beta";
const SRV_B = "srv_beta";
const T0 = "2026-01-01T00:00:00.000Z";

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await truncateAll(pg);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: VIEWER, teamId: TEAM_A, role: "viewer", isInstanceAdmin: false },
      { id: USER_B, teamId: TEAM_B, role: "owner" },
    ],
  });
  await seedServer(db);
  await seedServer(db, SRV_B);
  await db
    .update(servers)
    .set({ allTeams: false })
    .where(eq(servers.id, SRV_B));
  await db.insert(serverTeams).values({ serverId: SRV_B, teamId: TEAM_B });
  await db.insert(folders).values({
    id: "fld_private",
    teamId: TEAM_A,
    name: "Private",
    ownerUserId: USER_1,
    createdAt: T0,
    updatedAt: T0,
  });
  await seedApp(db, { id: APP_1 });
  await seedApp(db, { id: APP_2 });
  await seedApp(db, { id: APP_F, folderId: "fld_private" });
  await seedApp(db, { id: APP_B, teamId: TEAM_B });
  await db.insert(domains).values(
    [APP_1, APP_2, APP_B].map((appId) => ({
      id: `dom_${appId}`,
      appId,
      name: `${appId}.example.com`,
      status: "valid" as const,
      isPrimary: true,
      ssl: true,
      createdAt: T0,
    })),
  );
  await seedDatabase(db, { id: DB_A });
  await seedDatabase(db, { id: DB_B, teamId: TEAM_B });
  await seedDestination(db, { id: "dst_a" });
  await seedDestination(db, { id: "dst_b", teamId: TEAM_B });
  await seedBackup(db, {
    id: "bk_db",
    destinationId: "dst_a",
    databaseId: DB_A,
  });
  await seedBackup(db, {
    id: "bk_app",
    destinationId: "dst_a",
    targetKind: "app",
    appId: APP_1,
  });
  await seedBackup(db, {
    id: "bk_b",
    teamId: TEAM_B,
    destinationId: "dst_b",
    databaseId: DB_B,
  });
  await seedRun(db, {
    id: "run_app",
    destinationId: "dst_a",
    targetKind: "app",
    appId: APP_1,
  });
  await seedRun(db, {
    id: "run_b",
    teamId: TEAM_B,
    destinationId: "dst_b",
    targetKind: "app",
    appId: APP_B,
  });
  await db.insert(activities).values(
    [
      ["act_1", TEAM_A, APP_1],
      ["act_2", TEAM_A, APP_2],
      ["act_b", TEAM_B, APP_B],
    ].map(([id, teamId, appId]) => ({
      id,
      teamId,
      appId,
      type: "app" as const,
      message: id,
      actor: "someone",
      createdAt: T0,
    })),
  );
});

const badge = (capability: Capability, scope: TokenScope | null = null) => ({
  slug: "uptime",
  installationId: "ext_uptime",
  capability,
  scope,
});
const alone = <T>(
  capability: Capability,
  fn: () => Promise<T>,
  scope: TokenScope | null = null,
) =>
  runWithIdentity({ teamId: TEAM_A, extension: badge(capability, scope) }, fn);
const as = <T>(identity: RequestIdentity, fn: () => Promise<T>) =>
  runWithIdentity(identity, fn);

const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort();
const withKey = (key: string) => (err: unknown) =>
  err instanceof UserError && err.key === key;

const ONLY_APP_1: TokenScope = {
  teamIds: [TEAM_A],
  wholeTeamIds: [],
  projectIds: [],
  folderIds: [],
  appIds: [APP_1],
  appProjectIds: [],
};

test("alone, a view badge reads its whole team", async () => {
  await alone("view", async () => {
    assert.deepEqual(ids(await listApps()), [APP_F, APP_1, APP_2].sort());
    assert.equal((await getAppBySlug(APP_1))?.id, APP_1);
    assert.deepEqual((await listDomains()).map((d) => d.appId).sort(), [
      APP_1,
      APP_2,
    ]);
    assert.deepEqual(ids(await listDatabases()), [DB_A]);
    assert.equal((await getDatabase(DB_A))?.id, DB_A);
    assert.deepEqual(ids(await listBackups()), ["bk_app", "bk_db"]);
    assert.deepEqual(ids(await listBackupRuns({ appId: APP_1 })), ["run_app"]);
    assert.equal((await getTeam()).id, TEAM_A);
    assert.deepEqual((await listMembers()).map((m) => m.userId).sort(), [
      USER_1,
      VIEWER,
    ]);
    assert.deepEqual(ids(await listServers()), [SERVER_1]);
    assert.equal((await getServer(SERVER_1))?.id, SERVER_1);
  });
});

test("alone, the observability badges read their own data", async () => {
  await alone("view_activity", async () =>
    assert.deepEqual(ids(await listActivity()), ["act_1", "act_2"]),
  );
  await alone("view_metrics", async () => {
    assert.equal((await getAppMetrics(APP_1))?.id, APP_1);
    assert.equal((await getDatabaseMetrics(DB_A))?.id, DB_A);
  });
  await alone("view_logs", async () => {
    const app = await resolveLogsTarget(APP_1);
    const database = await resolveDatabaseLogsTarget(DB_A);
    for (const r of [app, database])
      assert.ok(!r.ok && !["forbidden", "not-found"].includes(r.reason));
  });
});

test("alone, a badge reads only what its capability covers", async () => {
  await alone("view", async () => {
    assert.deepEqual(await listActivity(), []);
    assert.equal(await getAppMetrics(APP_1), null);
    assert.deepEqual(await resolveLogsTarget(APP_1), {
      ok: false,
      reason: "forbidden",
    });
    assert.deepEqual(await listEnv(APP_1), []);
  });
});

test("alone, another team's data stays invisible", async () => {
  await alone("view", async () => {
    assert.equal(await getAppBySlug(APP_B), null);
    assert.deepEqual(await listDomains(APP_B), []);
    assert.equal(await getDatabase(DB_B), null);
    assert.deepEqual(await listBackupRuns({ appId: APP_B }), []);
    assert.equal(await getServer(SRV_B), null);
  });
  await alone("view_metrics", async () =>
    assert.equal(await getAppMetrics(APP_B), null),
  );
  await alone("view_logs", async () =>
    assert.deepEqual(await resolveLogsTarget(APP_B), {
      ok: false,
      reason: "not-found",
    }),
  );
});

test("alone, the badge scope narrows reach like a scoped token", async () => {
  await alone(
    "view",
    async () => {
      assert.deepEqual(ids(await listApps()), [APP_1]);
      assert.equal(await getAppBySlug(APP_2), null);
      assert.deepEqual(
        (await listDomains()).map((d) => d.appId),
        [APP_1],
      );
      assert.deepEqual(ids(await listBackups()), ["bk_app"]);
      await assert.rejects(listDatabases());
      await assert.rejects(getTeam());
      await assert.rejects(listMembers());
      assert.equal(await getServer(SERVER_1), null);
    },
    ONLY_APP_1,
  );
  await alone(
    "view_activity",
    async () => assert.deepEqual(ids(await listActivity()), ["act_1"]),
    ONLY_APP_1,
  );
});

test("alone, a badge opens the gate of its one capability and no other", async () => {
  const missing = withKey("access.permissionMissing");
  await alone("control_apps", async () => {
    assert.equal(
      (await requireAppCapability(APP_F, "control_apps")).userId,
      null,
    );
    await assert.rejects(requireAppCapability(APP_1, "deploy_apps"), missing);
    await assert.rejects(redeploy(APP_1), missing);
    await assert.rejects(
      requireAppCapability(APP_B, "control_apps"),
      withKey("apps.notFound"),
    );
  });
  await alone("organize_folders", async () => {
    await requireNodeCapability(
      { kind: "folder", id: "fld_private" },
      "organize_folders",
    );
    await assert.rejects(
      requireNodeCapability(
        { kind: "folder", id: "fld_b" },
        "organize_folders",
      ),
      withKey("folders.notFound"),
    );
  });
  await alone("view", async () => {
    await assert.rejects(redeploy(APP_1), missing);
    await assert.rejects(execInContainer(APP_1, "ls"));
    await assert.rejects(getConnectionString(DB_A), missing);
  });
  assert.equal((await db.select().from(deployments)).length, 0);
});

test("a click and a plain user read as before", async () => {
  const viewer = { userId: VIEWER, teamId: TEAM_A };
  await as(viewer, async () =>
    assert.deepEqual(ids(await listApps()), [APP_1, APP_2]),
  );
  await as({ ...viewer, extension: badge("view") }, async () =>
    assert.deepEqual(ids(await listApps()), [APP_1, APP_2]),
  );
  await as({ userId: USER_1, teamId: TEAM_A }, async () =>
    assert.deepEqual(ids(await listApps()), [APP_F, APP_1, APP_2].sort()),
  );
  await as({ ...viewer, extension: badge("view") }, async () =>
    assert.rejects(redeploy(APP_1), withKey("access.permissionMissing")),
  );
});

test("apps.env.read lists variables on a click, as manage_env does for a person", async () => {
  await db.insert(envVars).values({
    id: "env_1",
    appId: APP_1,
    key: "PORT",
    valueEnc: "3000",
    type: "plain",
    createdAt: T0,
    updatedAt: T0,
  });
  const read = EXTENSION_ACTIONS["apps.env.read"].capability as Capability;
  await as(
    { userId: USER_1, teamId: TEAM_A, extension: badge(read) },
    async () =>
      assert.deepEqual(
        (await listEnv(APP_1)).map((e) => e.key),
        ["PORT"],
      ),
  );
});

test("a click whose person is gone is refused, never read as alone", async () => {
  await pg.query(`update users set suspended = true where id = $1`, [VIEWER]);
  await as(
    { userId: VIEWER, teamId: TEAM_A, extension: badge("view") },
    async () => {
      await assert.rejects(listApps(), withKey("access.noActiveTeam"));
      await assert.rejects(getTeam());
    },
  );
});
