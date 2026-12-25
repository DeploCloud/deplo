import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import {
  teamQuotas,
  teamServerUsage,
  teamTraffic,
  teamWorkloadUsage,
} from "../../db/schema/control-plane/quotas";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { VOLUME_USAGE_CAPABILITY } from "../../infra/agent-client/hello-capabilities";
import {
  clearContainerHistory,
  recordContainerSample,
} from "../../monitoring/container-history";
import { runWithIdentity } from "../../auth/request-context";
import {
  captureFetch,
  type FetchCapture,
} from "../../notify/fetch-capture-test-helpers";
import { __settleAlertsForTest } from "../../notify/dispatch";
import { saveNotificationChannel } from "../notifications";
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
import {
  seedDatabase,
  seedDestination,
  seedRun,
  TRUNCATE_BACKUPS,
} from "../backup-test-helpers";
import { dbVolumeHostName } from "../databases/stack";
import { sampleTeamUsage } from "./usage";

const GIB = 1024 ** 3;
const T0 = new Date("2026-12-31T23:50:00Z");
const later = (min: number) => new Date(T0.getTime() + min * 60_000);
const APP_VOLUME = "deplo-web_data";
const DB_VOLUME = dbVolumeHostName("db-pg");

let db: TestDb;
let pg: PGlite;
let capture: FetchCapture;
let capabilities: string[] = [];
let sizes: Record<string, number> = {};
let traffic = { bytesIn: 0, bytesOut: 0, counterId: "c1" };
let trafficB = { bytesIn: 0, bytesOut: 0, counterId: "b1" };
let bandwidth: { bandwidthMbit: number; networks: string[] }[] = [];

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  __setAgentConnectorForTest(
    async () =>
      ({
        hello: async () => ({ capabilities }),
        applyTeamBandwidth: async (req: (typeof bandwidth)[number]) => {
          bandwidth.push(req);
          return { missingNetworks: [] };
        },
        teamUsage: async (teamIds: string[]) =>
          teamIds.map((teamId) => ({
            teamId,
            traffic: teamId === TEAM_B ? trafficB : traffic,
          })),
        volumeUsage: async (names: string[]) =>
          new Map(names.map((n) => [n, sizes[n] ?? 0])),
        close() {},
      }) as unknown as AgentConnection,
  );
});
after(async () => {
  __setAgentConnectorForTest();
  __resetTestDb();
  await pg.close();
});

const quota = (values: { diskGb?: number; backupGb?: number }) =>
  db
    .insert(teamQuotas)
    .values({ teamId: TEAM_A, updatedAt: T0.toISOString(), ...values });

beforeEach(async () => {
  capabilities = [VOLUME_USAGE_CAPABILITY, "quota.bandwidth"];
  sizes = {};
  traffic = { bytesIn: 0, bytesOut: 0, counterId: "c1" };
  trafficB = { bytesIn: 0, bytesOut: 0, counterId: "b1" };
  bandwidth = [];
  clearContainerHistory();
  await pg.exec(`${TRUNCATE_BACKUPS}
    ${TRUNCATE_PROJECT_GRAPH}
    truncate table team_quotas, team_server_usage, team_workload_usage, team_traffic, notification_alerts, notification_channels restart identity cascade;
    ${TRUNCATE_IDENTITY}`);
  await seedIdentity(db);
  await seedServer(db);
  await seedApp(db, {
    id: "prj_web",
    slug: "web",
    compose:
      "services:\n  web:\n    image: nginx\n    volumes:\n      - data:/d\nvolumes:\n  data:\n",
  });
  await seedDatabase(db, { id: "db_pg", name: "pg" });
  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    saveNotificationChannel(null, {
      kind: "discord",
      name: "",
      enabled: true,
      url: "https://discord/hook",
      target: "",
      emailFrom: "",
      emailProvider: "resend",
      smtpHost: "",
      smtpPort: 587,
      smtpUser: "",
      alerts: ["team_usage_high"],
    }),
  );
  capture = captureFetch();
});
afterEach(() => capture.restore());

async function alertsAfter(now: Date): Promise<string[]> {
  capture.calls.length = 0;
  await sampleTeamUsage(now);
  await __settleAlertsForTest();
  return capture.calls.map((c) => JSON.stringify(c.body));
}

const months = async () =>
  (await db.select().from(teamTraffic).orderBy(teamTraffic.month)).map((r) => [
    r.month,
    r.bytesIn,
    r.bytesOut,
  ]);

test("sampler skips a server without capabilities", async () => {
  capabilities = [];
  await quota({ diskGb: 10 });
  await sampleTeamUsage(T0);
  assert.deepEqual(await db.select().from(teamServerUsage), []);
  assert.deepEqual(await db.select().from(teamWorkloadUsage), []);
  assert.deepEqual(await months(), []);
  assert.deepEqual(bandwidth, []);
});

test("bandwidth is applied with 0 only", async () => {
  await quota({ diskGb: 10 });
  traffic = { bytesIn: 1000, bytesOut: 5000, counterId: "c1" };
  await sampleTeamUsage(T0);
  traffic = { bytesIn: 3000, bytesOut: 5500, counterId: "c1" };
  await sampleTeamUsage(later(5));
  assert.deepEqual(await months(), [["2026-12", 2000, 500]]);
  // A counter that changed id starts from zero, and the month is the sample's.
  traffic = { bytesIn: 400, bytesOut: 100, counterId: "c2" };
  await sampleTeamUsage(later(15));
  assert.deepEqual(await months(), [
    ["2026-12", 2000, 500],
    ["2027-01", 400, 100],
  ]);
  assert.equal(bandwidth.length, 3);
  for (const b of bandwidth) {
    assert.equal(b.bandwidthMbit, 0);
    assert.deepEqual(b.networks, [`deplo-team-${TEAM_A}`]);
  }
});

test("disk sums volumes of the team's Apps and databases per server", async () => {
  await seedServer(db, "srv_2");
  await seedApp(db, { id: "prj_two", slug: "two", serverId: "srv_2" });
  await quota({ diskGb: 100 });
  sizes = { [APP_VOLUME]: 2 * GIB, [DB_VOLUME]: 3 * GIB };
  await sampleTeamUsage(T0);
  const rows = await db
    .select()
    .from(teamServerUsage)
    .orderBy(teamServerUsage.serverId);
  assert.deepEqual(
    rows.map((r) => [r.serverId, r.diskBytes]),
    [
      ["srv_1", 5 * GIB],
      ["srv_2", 0],
    ],
  );
});

test("the workloads' CPU and memory are the last container reading", async () => {
  await quota({ diskGb: 10 });
  recordContainerSample({
    id: "prj_web",
    online: true,
    ts: T0.getTime(),
    cpu: 150,
    memUsed: 1234,
    running: 1,
  } as Parameters<typeof recordContainerSample>[0]);
  await sampleTeamUsage(T0);
  const [row] = await db.select().from(teamWorkloadUsage);
  assert.deepEqual(
    [row.workloadId, row.serverId, row.cpuMillis, row.memoryBytes],
    ["prj_web", "srv_1", 1500, 1234],
  );
  // A reading gone stale is not kept.
  await sampleTeamUsage(later(5));
  assert.deepEqual(await db.select().from(teamWorkloadUsage), []);
});

test("80% of diskGb raises team_usage_high once", async () => {
  await quota({ diskGb: 100 });
  const at = async (percent: number, min: number) => {
    sizes = { [APP_VOLUME]: percent * GIB };
    return (await alertsAfter(later(min))).length;
  };
  assert.equal(await at(79, 0), 0);
  assert.equal(await at(81, 5), 1);
  assert.equal(await at(85, 10), 0);
  assert.equal(await at(70, 15), 0);
  assert.equal(await at(81, 20), 1);
});

test("80% of backupGb raises it too, from the backups that are stored", async () => {
  await quota({ backupGb: 10 });
  await seedDestination(db, { id: "dst_1" });
  const run = (id: string, gib: number, status: "success" | "failed") =>
    seedRun(db, {
      id,
      destinationId: "dst_1",
      databaseId: "db_pg",
      sizeBytes: gib * GIB,
      status,
    });
  await run("run_1", 5, "success");
  await run("run_2", 4, "failed");
  assert.deepEqual(await alertsAfter(T0), []);
  await run("run_3", 3, "success");
  const [body, ...rest] = await alertsAfter(later(5));
  assert.deepEqual(rest, []);
  assert.match(body, /backup/i);
  assert.deepEqual(await alertsAfter(later(10)), []);
});

test("no quota or no diskGb: no alert", async () => {
  sizes = { [APP_VOLUME]: 500 * GIB };
  assert.deepEqual(await alertsAfter(T0), []);
  assert.deepEqual(await db.select().from(teamServerUsage), []);
  await quota({});
  assert.deepEqual(await alertsAfter(later(5)), []);
  const [row] = await db
    .select()
    .from(teamQuotas)
    .where(eq(teamQuotas.teamId, TEAM_A));
  assert.equal(row.diskWarned, false);
});

// After a Deplo move the month is copied but the last counter is not, and the agent's kept running.
test("the first reading of a counter is a baseline, never billed", async () => {
  await quota({ diskGb: 10 });
  await db
    .insert(teamTraffic)
    .values({ teamId: TEAM_A, month: "2026-12", bytesIn: 7, bytesOut: 9 });
  // A row written by the disk alone has no counter either.
  capabilities = [VOLUME_USAGE_CAPABILITY];
  await sampleTeamUsage(T0);
  capabilities = [VOLUME_USAGE_CAPABILITY, "quota.bandwidth"];
  traffic = { bytesIn: 9e9, bytesOut: 9e9, counterId: "c1" };
  await sampleTeamUsage(later(1));
  assert.deepEqual(await months(), [["2026-12", 7, 9]]);
  traffic = { bytesIn: 9e9 + 1, bytesOut: 9e9 + 2, counterId: "c1" };
  await sampleTeamUsage(later(5));
  assert.deepEqual(await months(), [["2026-12", 8, 11]]);
});

async function seedTeamB(diskGb: number) {
  await seedApp(db, {
    id: "prj_b",
    slug: "other",
    teamId: TEAM_B,
    compose:
      "services:\n  web:\n    image: nginx\n    volumes:\n      - data:/d\nvolumes:\n  data:\n",
  });
  await db
    .insert(teamQuotas)
    .values({ teamId: TEAM_B, diskGb, updatedAt: T0.toISOString() });
}

test("two teams on one server: neither disk nor traffic crosses over", async () => {
  await quota({ diskGb: 100 });
  await seedTeamB(100);
  sizes = { [APP_VOLUME]: 2 * GIB, "deplo-other_data": 7 * GIB };
  await sampleTeamUsage(T0);
  traffic = { bytesIn: 10, bytesOut: 20, counterId: "c1" };
  trafficB = { bytesIn: 300, bytesOut: 400, counterId: "b1" };
  await sampleTeamUsage(later(5));
  const disk = await db
    .select()
    .from(teamServerUsage)
    .orderBy(teamServerUsage.teamId);
  assert.deepEqual(
    disk.map((r) => [r.teamId, r.diskBytes]),
    [
      [TEAM_A, 2 * GIB],
      [TEAM_B, 7 * GIB],
    ],
  );
  const bytes = await db.select().from(teamTraffic).orderBy(teamTraffic.teamId);
  assert.deepEqual(
    bytes.map((r) => [r.teamId, r.bytesIn, r.bytesOut]),
    [
      [TEAM_A, 10, 20],
      [TEAM_B, 300, 400],
    ],
  );
  for (const b of bandwidth)
    assert.equal(b.networks.length, 1, "one team's networks per rule");
});

test("one team that cannot be recorded does not stop the others", async () => {
  await quota({ diskGb: 100 });
  await seedTeamB(10);
  // Not a whole number of bytes: the database refuses team A's row.
  traffic = { bytesIn: 1.5, bytesOut: 1.5, counterId: "c1" };
  sizes = { [APP_VOLUME]: GIB, "deplo-other_data": 9 * GIB };
  await sampleTeamUsage(T0);
  await __settleAlertsForTest();
  const rows = await db.select().from(teamServerUsage);
  assert.deepEqual(
    rows.map((r) => [r.teamId, r.diskBytes]),
    [[TEAM_B, 9 * GIB]],
  );
  const [b] = await db
    .select()
    .from(teamQuotas)
    .where(eq(teamQuotas.teamId, TEAM_B));
  assert.equal(b.diskWarned, true);
});
