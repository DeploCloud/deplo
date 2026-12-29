import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import {
  seedApp,
  seedDeployment,
  seedServer,
  SERVER_1,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";
import { __setTestDb, __resetTestDb } from "../../db/client";
import {
  memberships as membershipsTable,
  membershipCapabilities as membershipCapabilitiesTable,
} from "../../db/schema/control-plane/access-control";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import { runWithIdentity } from "../../auth/request-context";
import { capabilitiesForRole } from "../../membership-shared";
import {
  seedIdentity,
  TRUNCATE_IDENTITY,
  TEAM_A,
  TEAM_B,
  USER_1,
} from "../identity-test-helpers";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import { seedDestination } from "../backup-test-helpers";
import { canDeleteTeam, deleteTeam } from "./delete";
import { drainBackupSweeps } from "./backup-sweeps";

const USER_2 = "user_2";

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
  await pg.exec(TRUNCATE_IDENTITY);
});

async function addMembership(userId: string, teamId: string, role = "member") {
  const membershipId = `mem_${userId}_${teamId}`;
  await db.insert(membershipsTable).values({
    id: membershipId,
    userId,
    teamId,
    role,
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  await db.insert(membershipCapabilitiesTable).values(
    capabilitiesForRole(role as "owner" | "member" | "viewer").map((c) => ({
      membershipId,
      capability: c,
    })),
  );
}

async function teamExists(teamId: string): Promise<boolean> {
  const rows = await db
    .select({ id: teamsTable.id })
    .from(teamsTable)
    .where(eq(teamsTable.id, teamId));
  return rows.length > 0;
}

test("the founder deletes the team; cascades take the memberships", async () => {
  await seedIdentity(db);
  await addMembership(USER_1, TEAM_B);

  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    deleteTeam(TEAM_A),
  );

  assert.equal(await teamExists(TEAM_A), false);
  assert.equal(await teamExists(TEAM_B), true);
  const memberships = await db
    .select()
    .from(membershipsTable)
    .where(eq(membershipsTable.teamId, TEAM_A));
  assert.equal(memberships.length, 0);
});

test("an assigned owner (not the founder, not an admin) is rejected", async () => {
  await seedIdentity(db, {
    teams: [
      { id: TEAM_A, slug: "alpha" },
      { id: TEAM_B, slug: "beta" },
    ],
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: USER_2, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
    ],
  });
  await addMembership(USER_2, TEAM_B);

  await assert.rejects(
    runWithIdentity({ userId: USER_2, teamId: TEAM_A }, () =>
      deleteTeam(TEAM_A),
    ),
    /don't have permission to delete this team/,
  );
  assert.equal(await teamExists(TEAM_A), true);
});

test("an instance-admin member who is not the founder may delete", async () => {
  await seedIdentity(db, {
    teams: [
      { id: TEAM_A, slug: "alpha" },
      { id: TEAM_B, slug: "beta" },
    ],
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: USER_2, teamId: TEAM_A, role: "member", isInstanceAdmin: true },
    ],
  });
  await addMembership(USER_2, TEAM_B);

  await runWithIdentity({ userId: USER_2, teamId: TEAM_A }, () =>
    deleteTeam(TEAM_A),
  );
  assert.equal(await teamExists(TEAM_A), false);
});

test("the caller's only team can't be deleted", async () => {
  await seedIdentity(db);

  await assert.rejects(
    runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
      deleteTeam(TEAM_A),
    ),
    /only team/,
  );
  assert.equal(await teamExists(TEAM_A), true);
});

test("a teamId that is not the active team fails closed (stale tab)", async () => {
  await seedIdentity(db);
  await addMembership(USER_1, TEAM_B);

  await assert.rejects(
    runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
      deleteTeam(TEAM_B),
    ),
    /no longer the active team/,
  );
  assert.equal(await teamExists(TEAM_A), true);
  assert.equal(await teamExists(TEAM_B), true);
});

// A stale token is silently rescoped to the user's first team; the delete must refuse that.
test("a bearer token scoped to a team the user left fails closed", async () => {
  await seedIdentity(db);

  await assert.rejects(
    runWithIdentity({ userId: USER_1, teamId: TEAM_B }, () =>
      deleteTeam(TEAM_A),
    ),
    /scoped to a team the user no longer belongs to/,
  );
  assert.equal(await teamExists(TEAM_A), true);
});

test("on a legacy team with no founder, any owner may delete", async () => {
  await seedIdentity(db, {
    teams: [
      { id: TEAM_A, slug: "alpha", founderUserId: null },
      { id: TEAM_B, slug: "beta" },
    ],
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
    ],
  });
  await addMembership(USER_1, TEAM_B);

  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    deleteTeam(TEAM_A),
  );
  assert.equal(await teamExists(TEAM_A), false);
});

test("a team with a database, a backup destination, schedules and run history deletes cleanly", async () => {
  await seedIdentity(db);
  await addMembership(USER_1, TEAM_B);
  const T0 = "2026-01-01T00:00:00.000Z";
  await pg.exec(`
    insert into servers (id, name, host, type, status, ip, docker_version, traefik_enabled, cpu_cores, memory_mb, disk_gb, created_at)
      values ('srv_1', 's', 'h', 'remote', 'online', '1.2.3.4', 'x', true, 1, 1, 1, '${T0}')
      on conflict do nothing;
    insert into databases (id, team_id, name, type, version, username, db_name, status, server_id, host, port, connection_string_enc, exposed_publicly, size_mb, created_at)
      values ('db_x', '${TEAM_A}', 'd', 'postgres', '16', 'app', 'app', 'running', 'srv_1', 'db-d', 5432, 'enc', false, 0, '${T0}');
    insert into backup_destination (id, team_id, name, kind, provider, endpoint, region, bucket, access_key_enc, secret_key_enc, status, created_at)
      values ('s3_1', '${TEAM_A}', 'dest', 's3', 'aws', 'e', 'r', 'b', 'a', 's', 'connected', '${T0}');
    insert into backups (id, team_id, name, target_kind, database_id, app_id, destination_id, schedule, retention_count, last_status, enabled, created_at)
      values ('bak_1', '${TEAM_A}', 'nightly', 'database', 'db_x', null, 's3_1', '0 3 * * *', 7, 'never', true, '${T0}');
    insert into backup_runs (id, team_id, backup_id, target_kind, database_id, app_id, destination_id, target_id, object_key, size_bytes, status, started_at)
      values ('run_1', '${TEAM_A}', 'bak_1', 'database', 'db_x', null, 's3_1', 'db_x', 'k', 1, 'success', '${T0}');
  `);

  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    deleteTeam(TEAM_A),
  );

  assert.equal(await teamExists(TEAM_A), false);
  for (const [table, id] of [
    ["databases", "db_x"],
    ["backup_destination", "s3_1"],
    ["backups", "bak_1"],
    ["backup_runs", "run_1"],
  ]) {
    const left = await pg.query(`select id from ${table} where id = '${id}'`);
    assert.equal(left.rows.length, 0, `${table} row survived the delete`);
  }
});

test("canDeleteTeam reports the gate and the only-team guard", async () => {
  await seedIdentity(db, {
    teams: [
      { id: TEAM_A, slug: "alpha" },
      { id: TEAM_B, slug: "beta" },
    ],
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: USER_2, teamId: TEAM_A, role: "member", isInstanceAdmin: false },
    ],
  });

  assert.deepEqual(
    await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
      canDeleteTeam(),
    ),
    { allowed: true, onlyTeam: true },
  );

  await addMembership(USER_1, TEAM_B);
  assert.deepEqual(
    await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
      canDeleteTeam(),
    ),
    { allowed: true, onlyTeam: false },
  );

  assert.deepEqual(
    await runWithIdentity({ userId: USER_2, teamId: TEAM_A }, () =>
      canDeleteTeam(),
    ),
    { allowed: false, onlyTeam: true },
  );
});

test("the only team: the refusal names a way out the caller has", async () => {
  await seedIdentity(db, {
    teams: [{ id: TEAM_A, slug: "alpha" }],
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
    ],
  });
  const refused = (key: string) =>
    assert.rejects(
      runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
        deleteTeam(TEAM_A),
      ),
      (e) => (e as { key?: string }).key === key,
    );
  const profile = Symbol.for("deplo.instance-profile");
  const g = globalThis as Record<symbol, unknown>;
  await refused("teams.delete.onlyTeam");
  g[profile] = "hosting";
  try {
    await refused("teams.delete.onlyTeamHosting");
  } finally {
    delete g[profile];
  }
});

test("a deleted team's stacks are queued for teardown, with no team left to name", async () => {
  await seedIdentity(db);
  await addMembership(USER_1, TEAM_B);
  const T0 = "2026-01-01T00:00:00.000Z";
  await pg.exec(`delete from pending_teardowns;`);
  await pg.exec(`
    insert into servers (id, name, host, type, status, ip, docker_version, traefik_enabled, cpu_cores, memory_mb, disk_gb, created_at)
      values ('srv_1', 's', 'h', 'remote', 'online', '1.2.3.4', 'x', true, 1, 1, 1, '${T0}')
      on conflict do nothing;
    insert into databases (id, team_id, name, type, version, username, db_name, status, server_id, host, port, connection_string_enc, exposed_publicly, size_mb, created_at)
      values ('db_x', '${TEAM_A}', 'd', 'postgres', '16', 'app', 'app', 'running', 'srv_1', 'db-d', 5432, 'enc', false, 0, '${T0}');
  `);
  await seedApp(db, { id: "prj_1", teamId: TEAM_A, slug: "blink" });

  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    deleteTeam(TEAM_A),
  );

  let rows: { deploy_key: string; team_id: string | null }[] = [];
  for (let i = 0; i < 100; i++) {
    rows = (
      await pg.query<{ deploy_key: string; team_id: string | null }>(
        `select deploy_key, team_id from pending_teardowns order by deploy_key`,
      )
    ).rows;
    if (rows.length >= 2) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.deepEqual(
    rows.map((r) => r.deploy_key),
    ["blink", "db-d"],
  );
  assert.deepEqual(
    rows.map((r) => r.team_id),
    [null, null],
  );
});

// The rows go with the team: before this queue, a restart mid-sweep left a customer's backups in the bucket for ever.
test("a deleted team's backups that could not go yet are swept later, or left to staff after a week", async () => {
  await seedIdentity(db);
  await addMembership(USER_1, TEAM_B);
  await pg.exec(TRUNCATE_PROJECT_GRAPH);
  await pg.exec(`delete from pending_backup_sweeps;`);
  await seedServer(db, SERVER_1, { deploHost: true });
  await seedDestination(db, { id: "s3_1", name: "Nightly bucket" });
  const queued = async () =>
    (
      await pg.query<{ id: string; sweep_enc: string; created_at: string }>(
        `select id, sweep_enc, created_at::text from pending_backup_sweeps`,
      )
    ).rows;
  let up = false;
  const deleted: string[] = [];
  __setAgentConnectorForTest(async (serverId) => {
    if (!up) throw new Error("offline");
    return {
      hello: async () => ({ capabilities: ["backup"] }),
      s3Delete: async (t: { objectKey: string }, prefix: boolean) => {
        deleted.push(`${serverId} ${t.objectKey} ${prefix}`);
        return { ok: true, error: "", deleted: 1 };
      },
      close() {},
    } as unknown as AgentConnection;
  });
  const warnings: string[] = [];
  const warn = console.warn;
  console.warn = (m: unknown) => void warnings.push(String(m));
  const announced = () =>
    warnings.filter((w) => w.includes("Nightly bucket")).length;
  try {
    await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
      deleteTeam(TEAM_A),
    );
    for (let i = 0; i < 100 && announced() === 0; i++)
      await new Promise((r) => setTimeout(r, 20));
    const [row] = await queued();
    assert.ok(row, "still named after the team's rows are gone");
    assert.ok(!row.sweep_enc.includes("AKIA_TEST"), "its keys are sealed");

    await drainBackupSweeps();
    assert.equal((await queued()).length, 1, "tried again, and kept");
    assert.equal(announced(), 1);

    await drainBackupSweeps(new Date(Date.now() + 8 * 24 * 60 * 60_000));
    assert.equal((await queued()).length, 0, "a week on, staff clear it");
    assert.equal(announced(), 2);

    await pg.query(
      `insert into pending_backup_sweeps (id, sweep_enc, created_at) values ($1, $2, $3)`,
      [row.id, row.sweep_enc, row.created_at],
    );
    up = true;
    await drainBackupSweeps();
    assert.deepEqual(deleted, [`${SERVER_1} deplo/${TEAM_A}/ true`]);
    assert.equal((await queued()).length, 0);
  } finally {
    console.warn = warn;
    __setAgentConnectorForTest();
  }
});

// Queued in the same transaction as the delete: a team whose stacks cannot be recorded is not deleted.
test("a team whose teardowns cannot be queued is kept", async () => {
  await seedIdentity(db);
  await addMembership(USER_1, TEAM_B);
  await seedApp(db, { id: "prj_1", teamId: TEAM_A, slug: "blink" });
  const refuseInserts = (tx: object) =>
    new Proxy(tx, {
      get(t, p, r) {
        if (p === "insert") throw new Error("pool exhausted");
        return Reflect.get(t, p, r);
      },
    });
  const failing = new Proxy(db as object, {
    get(t, p, r) {
      if (p === "transaction")
        return (cb: (tx: object) => Promise<unknown>) =>
          db.transaction((tx) => cb(refuseInserts(tx)));
      return Reflect.get(t, p, r);
    },
  }) as TestDb;
  __setTestDb(failing);
  try {
    await assert.rejects(
      runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
        deleteTeam(TEAM_A),
      ),
      /pool exhausted/,
    );
  } finally {
    __setTestDb(db);
  }
  assert.equal(await teamExists(TEAM_A), true);
});

test("a build still going is stopped, so it cannot start an App nobody owns any more", async () => {
  await seedIdentity(db);
  await addMembership(USER_1, TEAM_B);
  await pg.exec(TRUNCATE_PROJECT_GRAPH);
  await seedServer(db);
  await seedApp(db, { id: "prj_1", teamId: TEAM_A });
  await seedDeployment(db, {
    id: "dpl_1",
    appId: "prj_1",
    status: "building",
  });
  const running = ((globalThis as Record<symbol, unknown>)[
    Symbol.for("deplo.agent-deploy.running")
  ] ??= new Map()) as Map<string, { serverId: string; canceled: boolean }>;
  const build = { serverId: SERVER_1, canceled: false };
  running.set("dpl_1", build);
  try {
    await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
      deleteTeam(TEAM_A),
    );
    assert.equal(await teamExists(TEAM_A), false);
    assert.equal(build.canceled, true);
  } finally {
    running.delete("dpl_1");
  }
});
