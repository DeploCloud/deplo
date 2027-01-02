import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";

process.env.DEPLO_DATA_DIR = mkdtempSync(join(tmpdir(), "deplo-pg-"));

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { runWithIdentity } from "../../auth/request-context";
import { ALL_CAPABILITIES } from "../../types/identity";
import { MANAGED_CEILING } from "../../capabilities";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import {
  __resetQueueForTest,
  __setRunnerForTest,
} from "../../deploy/deploy-queue";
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
import { teams } from "../../db/schema/control-plane/identity";
import { ipAssignments } from "../../db/schema/control-plane/network";
import { seedDatabase, TRUNCATE_BACKUPS } from "../backup-test-helpers";
import { createApp } from "../apps/create";
import { createDatabase } from "../databases/provision";
import { createDatabaseForApp } from "../databases/create-for-app";
import { writeTeamCeiling } from "../team-lifecycle/ceiling";
import { assertQuotaServer, placeQuotaWorkload } from "./placement";
import { setTeamQuota, type QuotaInput } from "./quota";

const PROFILE = Symbol.for("deplo.instance-profile");
const STAFF = "user_staff";
const TWO = [
  { id: "srv_1", name: "srv_1" },
  { id: "srv_2", name: "srv_2" },
];

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  __setRunnerForTest(async () => {});
  __setAgentConnectorForTest(
    async () =>
      new Proxy(
        {},
        {
          get(_t, prop: string) {
            if (prop === "then") return undefined;
            if (prop === "close") return () => {};
            return async () => ({
              ok: true,
              exists: false,
              yaml: "",
              available: true,
              capabilities: [],
            });
          },
        },
      ) as unknown as AgentConnection,
  );
});
after(async () => {
  __resetQueueForTest();
  __setAgentConnectorForTest();
  __resetTestDb();
  await pg.close();
});
beforeEach(async () => {
  delete (globalThis as Record<symbol, unknown>)[PROFILE];
  await pg.exec(`${TRUNCATE_BACKUPS}
    ${TRUNCATE_PROJECT_GRAPH}
    truncate table team_quotas, team_ceilings, ip_assignments, activities restart identity cascade;
    ${TRUNCATE_IDENTITY}`);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
      { id: STAFF, teamId: TEAM_A, role: "owner", isInstanceAdmin: true },
    ],
  });
  // A Deplo with Origin asks its staff for a second factor.
  await pg.exec(
    `update users set two_factor_enabled = true where id = '${STAFF}'`,
  );
  // 4 cores, 8192 MiB, 100 GiB each: 16000 millicores, 7372 MiB and 90 GiB to sell.
  await seedServer(db, "srv_1", { provisioned: true });
  await seedServer(db, "srv_2", { provisioned: true });
});

const withOrigin = () => {
  (globalThis as Record<symbol, unknown>)[PROFILE] = "origin";
};
const as = <T>(userId: string, fn: () => Promise<T>) =>
  runWithIdentity({ userId, teamId: TEAM_A }, fn);
const quota = (teamId: string, q: QuotaInput) =>
  as(STAFF, () => setTeamQuota(teamId, q));
const keyOf = (key: string) => (e: unknown) =>
  (e as { key?: string }).key === key;
const app = (userId: string, serverId?: string) =>
  as(userId, () =>
    createApp({
      name: "shop",
      source: "docker-image",
      dockerImage: "nginx:1",
      repo: null,
      serverId,
      noAutoDomain: true,
      deploy: false,
    }),
  );
// Provisioning runs behind the call: wait, or it outlives the test database.
async function settled<T extends { id: string }>(made: Promise<T>) {
  const row = await made;
  for (;;) {
    const { rows } = await pg.query(
      `select 1 from databases where id = '${row.id}' and status = 'provisioning'`,
    );
    if (!rows.length) return row;
    await new Promise((r) => setTimeout(r, 10));
  }
}
const database = (userId: string, serverId?: string) =>
  settled(
    as(userId, () =>
      createDatabase({
        name: "orders",
        type: "postgres",
        version: "16",
        serverId,
      }),
    ),
  );
const count = async (table: string) =>
  Number(
    (
      (await pg.query(`select count(*) as n from ${table}`)).rows[0] as {
        n: string;
      }
    ).n,
  );
/** Another team already holds this much of the server. */
async function occupy(serverId: string, q: QuotaInput) {
  await quota(TEAM_B, q);
  await seedApp(db, { id: "prj_other", teamId: TEAM_B, serverId });
}

test("standard profile: placement is unchanged", async () => {
  await quota(TEAM_A, { memoryMb: 100_000 });
  assert.equal((await app(USER_1)).serverId, "srv_1");
  await assert.rejects(database(USER_1), keyOf("databases.server.pick"));
  assert.equal(await placeQuotaWorkload(TEAM_A, TWO), null);
  await assertQuotaServer(TEAM_A, TWO[0]!);
  // A quota that fits no server the team runs on still saves.
  await quota(TEAM_A, { memoryMb: 200_000 });
});

test("picks the server with most sold room", async () => {
  withOrigin();
  await occupy("srv_1", { memoryMb: 1024 });
  await quota(TEAM_A, { memoryMb: 1024 });
  assert.equal((await app(USER_1)).serverId, "srv_2");
  assert.equal((await database(USER_1)).serverId, "srv_2");
});

test("a team stays on the server it already uses", async () => {
  withOrigin();
  await occupy("srv_2", { memoryMb: 1024 });
  await seedApp(db, { id: "prj_web", serverId: "srv_2" });
  await quota(TEAM_A, { memoryMb: 1024 });
  assert.equal((await placeQuotaWorkload(TEAM_A, TWO))?.id, "srv_2");
});

const holdIp = (serverId: string, releasedAt: string | null = null) =>
  db.insert(ipAssignments).values({
    id: `ipa_${serverId}`,
    serverId,
    address: "203.0.113.20",
    teamId: TEAM_A,
    teamName: "A",
    assignedBy: "staff",
    assignedAt: "2026-12-01T00:00:00.000Z",
    releasedAt,
  });

for (const sold of [true, false])
  test(`a team's first App lands where its dedicated IP is${sold ? "" : ", quota or not"}`, async () => {
    withOrigin();
    if (sold) await quota(TEAM_A, { memoryMb: 1024 });
    await holdIp("srv_2");
    assert.equal((await placeQuotaWorkload(TEAM_A, TWO))?.id, "srv_2");
    await db.update(ipAssignments).set({ releasedAt: "2026-12-02T00:00:00Z" });
    assert.notEqual((await placeQuotaWorkload(TEAM_A, TWO))?.id, "srv_2");
  });

test("a new team starts on the server planned for it, while that one has room", async () => {
  withOrigin();
  const place = async () => (await placeQuotaWorkload(TEAM_A, TWO))?.id;
  await db.update(teams).set({ plannedServerId: "srv_2" });
  assert.equal(await place(), "srv_2");
  await quota(TEAM_A, { memoryMb: 1024 });
  assert.equal((await app(USER_1)).serverId, "srv_2");
  await pg.exec("delete from apps");
  await occupy("srv_2", { memoryMb: 7000 });
  assert.equal(await place(), "srv_1");
  await db.update(teams).set({ plannedServerId: "srv_gone" });
  assert.equal(await place(), "srv_1");
  await db.update(teams).set({ plannedServerId: "srv_2" });
  await seedApp(db, { id: "prj_1", slug: "one", serverId: "srv_1" });
  assert.equal(await place(), "srv_1");
});

test("a team that runs somewhere stays there, on the server of its IP when it runs on two", async () => {
  withOrigin();
  await quota(TEAM_A, { memoryMb: 1024 });
  await seedApp(db, { id: "prj_1", slug: "one", serverId: "srv_1" });
  await holdIp("srv_2");
  assert.equal((await placeQuotaWorkload(TEAM_A, TWO))?.id, "srv_1");
  await seedApp(db, { id: "prj_2", slug: "two", serverId: "srv_2" });
  assert.equal((await placeQuotaWorkload(TEAM_A, TWO))?.id, "srv_2");
});

test("the room a team holds an IP for is not sold to another", async () => {
  withOrigin();
  await quota(TEAM_A, { memoryMb: 6000 });
  await holdIp("srv_2");
  await quota(TEAM_B, { memoryMb: 2000 });
  assert.equal(
    await placeQuotaWorkload(TEAM_B, [TWO[1]!]).catch(() => null),
    null,
  );
});

test("memory and disk never oversell; cpu oversells by the ratio", async () => {
  withOrigin();
  const fits = async (q: QuotaInput) => {
    await quota(TEAM_A, q);
    return assertQuotaServer(TEAM_A, TWO[0]!).then(
      () => true,
      (e) => !keyOf("teams.quota.noRoom")(e),
    );
  };
  assert.equal(await fits({ memoryMb: 7372 }), true);
  assert.equal(await fits({ memoryMb: 7373 }), false);
  assert.equal(await fits({ diskGb: 90 }), true);
  assert.equal(await fits({ diskGb: 91 }), false);
  assert.equal(await fits({ cpuMillis: 16_000 }), true);
  assert.equal(await fits({ cpuMillis: 16_001 }), false);
});

test("no room: refused before any row is written", async () => {
  withOrigin();
  await pg.exec(
    `update servers set cpu_cores = 0, memory_mb = 0, disk_gb = 0 where id = 'srv_2'`,
  );
  await quota(TEAM_A, { memoryMb: 100_000 });
  await assert.rejects(app(STAFF), (e) => {
    assert.match((e as Error).message, /srv_1 .*memory.*srv_2 .*size/);
    return keyOf("teams.quota.noRoom")(e);
  });
  await assert.rejects(database(STAFF), keyOf("teams.quota.noRoom"));
  await assert.rejects(app(STAFF, "srv_1"), keyOf("teams.quota.noRoom"));
  assert.equal(await count("apps"), 0);
  assert.equal(await count("databases"), 0);
  assert.equal(await count("projects"), 0);
  // A team with no App of its own gets one Environment per App: refused before that too.
  await as(STAFF, () =>
    writeTeamCeiling(
      TEAM_A,
      ALL_CAPABILITIES.filter((c) => c !== "create_apps"),
      { actor: "t" },
    ),
  );
  const alone = runWithIdentity(
    {
      teamId: TEAM_A,
      extension: {
        slug: "ops",
        installationId: "inst_ops",
        capability: "create_apps",
        scope: null,
      },
    },
    () =>
      createApp({
        name: "shop",
        source: "docker-image",
        dockerImage: "nginx:1",
        repo: null,
      }),
  );
  await assert.rejects(alone, keyOf("teams.quota.noRoom"));
  assert.equal(await count("projects"), 0);
});

test("a quota that outgrows a server the team runs on is not saved", async () => {
  withOrigin();
  await seedApp(db, { id: "prj_web", serverId: "srv_1" });
  await quota(TEAM_A, { memoryMb: 4096 });
  await assert.rejects(
    quota(TEAM_A, { memoryMb: 8000 }),
    keyOf("teams.quota.noRoom"),
  );
  const [row] = (await pg.query(`select memory_mb from team_quotas`)).rows;
  assert.deepEqual(row, { memory_mb: 4096 });
  // Shrinking is never refused, even on a server since oversold.
  await pg.exec(`update servers set memory_mb = 2048 where id = 'srv_1'`);
  await quota(TEAM_A, { memoryMb: 3000 });
});

test("Origin: a capped member picks no server at creation", async () => {
  withOrigin();
  await as(STAFF, () =>
    writeTeamCeiling(TEAM_A, MANAGED_CEILING, { actor: "t" }),
  );
  const refused = keyOf("teams.ceiling.serverChoice");
  await assert.rejects(app(USER_1, "srv_2"), refused);
  await assert.rejects(database(USER_1, "srv_2"), refused);
  await assert.rejects(
    as(USER_1, () =>
      createApp({
        name: "shop",
        source: "docker-image",
        dockerImage: "nginx:1",
        repo: null,
        buildServerId: "srv_2",
      }),
    ),
    refused,
  );
  assert.equal(await count("apps"), 0);
  // With no quota, a database still lands somewhere without being asked.
  assert.equal((await database(USER_1)).serverId, "srv_1");
  // Beside its App is not a choice.
  await seedApp(db, { id: "prj_web", serverId: "srv_2" });
  const made = await settled(
    as(USER_1, () =>
      createDatabaseForApp({
        appId: "prj_web",
        key: "DATABASE_URL",
        name: "cache",
        type: "redis",
        version: "7",
      }),
    ),
  );
  assert.equal(made.serverId, "srv_2");
  // Staff still pick.
  assert.equal((await app(STAFF, "srv_2")).serverId, "srv_2");
});

test("a hand pick is checked for room, except where the team already runs", async () => {
  withOrigin();
  await occupy("srv_1", { memoryMb: 6000 });
  await seedDatabase(db, { id: "db_main", name: "main", serverId: "srv_2" });
  await quota(TEAM_A, { memoryMb: 6000 });
  await assert.rejects(
    assertQuotaServer(TEAM_A, TWO[0]!),
    keyOf("teams.quota.noRoom"),
  );
  await assertQuotaServer(TEAM_A, TWO[1]!);
});

async function cappedOnSecondServer() {
  await as(STAFF, () =>
    writeTeamCeiling(TEAM_A, MANAGED_CEILING, { actor: "t" }),
  );
  await seedApp(db, { id: "prj_web", serverId: "srv_2" });
}

test("Origin: without a quota Deplo keeps a team on its server", async () => {
  withOrigin();
  await cappedOnSecondServer();
  assert.equal((await database(USER_1)).serverId, "srv_2");
  assert.equal((await app(USER_1)).serverId, "srv_2");
  // A pick is still a pick.
  assert.equal((await app(STAFF, "srv_1")).serverId, "srv_1");
});

test("standard profile: without a quota the first server, as before", async () => {
  await cappedOnSecondServer();
  await assert.rejects(database(USER_1), keyOf("databases.server.pick"));
  assert.equal((await app(USER_1)).serverId, "srv_1");
});

test("an extension alone picks a server, if it has room", async () => {
  withOrigin();
  await occupy("srv_1", { memoryMb: 6000 });
  await quota(TEAM_A, { memoryMb: 6000 });
  await as(STAFF, () =>
    writeTeamCeiling(TEAM_A, MANAGED_CEILING, { actor: "t" }),
  );
  const alone = (serverId: string) =>
    runWithIdentity(
      {
        teamId: TEAM_A,
        extension: {
          slug: "ops",
          installationId: "inst_ops",
          capability: "create_apps",
          scope: null,
        },
      },
      () =>
        createApp({
          name: "shop",
          source: "docker-image",
          dockerImage: "nginx:1",
          repo: null,
          serverId,
          noAutoDomain: true,
          deploy: false,
        }),
    );
  await assert.rejects(alone("srv_1"), (e) => {
    assert.match((e as Error).message, /srv_1 .*memory/);
    return keyOf("teams.quota.noRoom")(e);
  });
  assert.equal((await alone("srv_2")).serverId, "srv_2");
});

test("Origin: an unprovisioned server is nobody's home for a database", async () => {
  withOrigin();
  await cappedOnSecondServer();
  await pg.exec(
    `update servers set agent_cert_fingerprint = null where id = 'srv_2'`,
  );
  assert.equal((await database(USER_1)).serverId, "srv_1");
});
