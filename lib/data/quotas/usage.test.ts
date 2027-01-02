import { test, before, after, beforeEach, afterEach, mock } from "node:test";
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
  workloadServerUsage,
  workloadTraffic,
} from "../../db/schema/control-plane/quotas";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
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
import { readTeamUsage, readWorkloadUsage } from "./resources";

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
let diskFails = false;
let traffic = { bytesIn: 0, bytesOut: 0, counterId: "c1" };
let trafficB = { bytesIn: 0, bytesOut: 0, counterId: "b1" };
let bandwidth: {
  bandwidthMbit: number;
  networks: string[];
  workloads: string[];
}[] = [];
type Counter = { bytesIn: number; bytesOut: number; counterId: string };
/** What each server's agent has counted, by App or database. */
let perApp: Record<string, Record<string, Counter>> = {};
let offline: string[] = [];
/** Deleted teams the agent still counts. */
let gone: string[] = [];
/** Runs while the server is being measured. */
let meanwhile: () => Promise<unknown> = async () => {};

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  __setAgentConnectorForTest(async (serverId: string) => {
    if (offline.includes(serverId)) throw new Error("offline");
    const asked = new Map<string, string[]>();
    return {
      hello: async () => ({ capabilities }),
      applyTeamBandwidth: async (req: (typeof bandwidth)[number]) => {
        bandwidth.push(req);
        asked.set((req as unknown as { teamId: string }).teamId, req.workloads);
        return { missingNetworks: [] };
      },
      removeTeamBandwidth: async (teamId: string) => {
        gone = gone.filter((id) => id !== teamId);
        asked.delete(teamId);
      },
      teamUsage: async () =>
        [...asked.keys(), ...gone].map((teamId) => ({
          teamId,
          traffic: teamId === TEAM_B ? trafficB : traffic,
          workloadTraffic: (asked.get(teamId) ?? []).flatMap((id) => {
            const c = perApp[serverId]?.[id];
            return c ? [{ id, traffic: c }] : [];
          }),
        })),
      volumeUsage: async (names: string[]) => {
        if (diskFails) throw new Error("disk");
        await meanwhile();
        return new Map(names.map((n) => [n, sizes[n] ?? 0]));
      },
      close() {},
    } as unknown as AgentConnection;
  });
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

const PROFILE = Symbol.for("deplo.instance-profile");
const withOrigin = () => {
  (globalThis as Record<symbol, unknown>)[PROFILE] = "origin";
};

beforeEach(async () => {
  delete (globalThis as Record<symbol, unknown>)[PROFILE];
  capabilities = [VOLUME_USAGE_CAPABILITY, "quota.bandwidth"];
  sizes = {};
  traffic = { bytesIn: 0, bytesOut: 0, counterId: "c1" };
  trafficB = { bytesIn: 0, bytesOut: 0, counterId: "b1" };
  bandwidth = [];
  perApp = {};
  offline = [];
  diskFails = false;
  meanwhile = async () => {};
  clearContainerHistory();
  await pg.exec(`${TRUNCATE_BACKUPS}
    ${TRUNCATE_PROJECT_GRAPH}
    truncate table team_quotas, team_server_usage, team_workload_usage, team_traffic, workload_server_usage, workload_traffic, notification_alerts, notification_channels restart identity cascade;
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

test("the alert says limit, and plan on a Deplo with Origin", async () => {
  await quota({ diskGb: 100 });
  sizes = { [APP_VOLUME]: 90 * GIB };
  const [body] = await alertsAfter(T0);
  assert.match(body, /disk limit/);
  assert.doesNotMatch(body, /plan/i);
  sizes = {};
  await alertsAfter(later(5));
  withOrigin();
  sizes = { [APP_VOLUME]: 90 * GIB };
  assert.match((await alertsAfter(later(10)))[0], /disk space in its plan/);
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

test("80% of backupGb raises it too, from the backups that are stored, on a Deplo with Origin", async () => {
  withOrigin();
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

const PER_APP = [
  VOLUME_USAGE_CAPABILITY,
  "quota.bandwidth",
  "quota.bandwidth.workloads",
];
const at = (bytesIn: number, bytesOut: number, counterId = "a1"): Counter => ({
  bytesIn,
  bytesOut,
  counterId,
});
const usageOf = (
  id: string,
  now: Date,
  month: "current" | "previous" = "current",
) => readWorkloadUsage(TEAM_A, id, month, now);
const trafficOf = async (id: string, now: Date) => {
  const u = await usageOf(id, now);
  return [u.trafficInBytes, u.trafficOutBytes];
};

test("two workloads on one network: each has its own disk and traffic", async () => {
  capabilities = PER_APP;
  await quota({ diskGb: 100 });
  sizes = { [APP_VOLUME]: 2 * GIB, [DB_VOLUME]: 3 * GIB };
  perApp = { srv_1: { prj_web: at(0, 0), db_pg: at(0, 0, "d1") } };
  await sampleTeamUsage(T0);
  assert.deepEqual(bandwidth[0]!.workloads, ["db_pg", "prj_web"]);
  assert.deepEqual(bandwidth[0]!.networks, [`deplo-team-${TEAM_A}`]);
  traffic = { bytesIn: 100, bytesOut: 200, counterId: "c1" };
  perApp = { srv_1: { prj_web: at(90, 150), db_pg: at(10, 50, "d1") } };
  await sampleTeamUsage(later(5));
  const web = await usageOf("prj_web", later(5));
  assert.deepEqual(web, {
    cpuMillis: null,
    memoryBytes: null,
    diskBytes: 2 * GIB,
    trafficInBytes: 90,
    trafficOutBytes: 150,
    sampledAt: later(5).toISOString(),
  });
  assert.equal((await usageOf("db_pg", later(5))).diskBytes, 3 * GIB);
  assert.deepEqual(await trafficOf("db_pg", later(5)), [10, 50]);
  // The team's own number is still its own counter.
  assert.deepEqual(await months(), [["2026-12", 100, 200]]);
  // In January the traffic of December stays, the rest is not kept.
  perApp.srv_1!.prj_web = at(95, 150);
  await sampleTeamUsage(later(15));
  assert.deepEqual(await trafficOf("prj_web", later(15)), [5, 0]);
  assert.deepEqual(await usageOf("prj_web", later(15), "previous"), {
    cpuMillis: null,
    memoryBytes: null,
    diskBytes: null,
    trafficInBytes: 90,
    trafficOutBytes: 150,
    sampledAt: null,
  });
});

test("an older agent: each App's traffic is not measured, the team's is", async () => {
  await quota({ diskGb: 100 });
  sizes = { [APP_VOLUME]: GIB };
  perApp = { srv_1: { prj_web: at(5, 5) } };
  await sampleTeamUsage(T0);
  traffic = { bytesIn: 100, bytesOut: 200, counterId: "c1" };
  await sampleTeamUsage(later(5));
  for (const b of bandwidth) assert.deepEqual(b.workloads, []);
  assert.deepEqual(await months(), [["2026-12", 100, 200]]);
  assert.deepEqual(await trafficOf("prj_web", later(5)), [null, null]);
  assert.equal((await usageOf("prj_web", later(5))).diskBytes, GIB);
  // The agent is updated: what its first counter already holds was the team's before.
  capabilities = PER_APP;
  traffic = { bytesIn: 130, bytesOut: 200, counterId: "c1" };
  await sampleTeamUsage(later(6));
  assert.deepEqual(await months(), [["2026-12", 130, 200]]);
  assert.deepEqual(await trafficOf("prj_web", later(6)), [0, 0]);
});

test("a counter that restarts adds what it holds, with the same id too", async () => {
  capabilities = PER_APP;
  await quota({ diskGb: 100 });
  const sample = async (min: number, team: Counter, app: Counter) => {
    traffic = team;
    perApp = { srv_1: { prj_web: app } };
    await sampleTeamUsage(later(min));
  };
  await sample(0, at(1000, 0, "c1"), at(1000, 0));
  await sample(1, at(1100, 0, "c1"), at(1100, 0));
  await sample(2, at(30, 0, "c2"), at(30, 0, "a2"));
  assert.deepEqual(await months(), [["2026-12", 130, 0]]);
  assert.deepEqual(await trafficOf("prj_web", later(2)), [130, 0]);
  // Something emptied the firewall: the counters come back with the numbers they had.
  await sample(3, at(7, 0, "c2"), at(7, 0, "a2"));
  assert.deepEqual(await months(), [["2026-12", 137, 0]]);
  assert.deepEqual(await trafficOf("prj_web", later(3)), [137, 0]);
});

test("an App that moves keeps its month, and both servers' bytes count once", async () => {
  capabilities = PER_APP;
  await seedServer(db, "srv_2");
  await quota({ diskGb: 100 });
  sizes = { [APP_VOLUME]: GIB };
  perApp = { srv_1: { prj_web: at(0, 0) } };
  await sampleTeamUsage(T0);
  perApp = { srv_1: { prj_web: at(100, 0) } };
  await sampleTeamUsage(later(1));
  await db
    .update(appsTable)
    .set({ serverId: "srv_2" })
    .where(eq(appsTable.id, "prj_web"));
  // Moved, and not read there yet.
  assert.equal((await usageOf("prj_web", later(1))).diskBytes, null);
  // The old server's last bytes; the new one's counter was there before, with bytes of an earlier stay.
  perApp = {
    srv_1: { prj_web: at(110, 0) },
    srv_2: { prj_web: at(5000, 0, "z1") },
  };
  await sampleTeamUsage(later(2));
  assert.deepEqual(await trafficOf("prj_web", later(2)), [110, 0]);
  assert.equal((await usageOf("prj_web", later(2))).diskBytes, GIB);
  perApp.srv_2!.prj_web = at(5003, 0, "z1");
  await sampleTeamUsage(later(3));
  assert.deepEqual(await trafficOf("prj_web", later(3)), [113, 0]);
  const rows = await db
    .select()
    .from(workloadServerUsage)
    .where(eq(workloadServerUsage.workloadId, "prj_web"))
    .orderBy(workloadServerUsage.serverId);
  assert.deepEqual(
    rows.map((r) => [r.serverId, r.diskBytes]),
    [
      ["srv_1", null],
      ["srv_2", GIB],
    ],
  );
});

test("a server that is off adds nothing, and its bytes once it is back", async () => {
  capabilities = PER_APP;
  await quota({ diskGb: 100 });
  sizes = { [APP_VOLUME]: GIB };
  perApp = { srv_1: { prj_web: at(10, 10) } };
  await sampleTeamUsage(T0);
  offline = ["srv_1"];
  await sampleTeamUsage(later(1));
  assert.deepEqual(await trafficOf("prj_web", later(1)), [0, 0]);
  offline = [];
  perApp = { srv_1: { prj_web: at(25, 10) } };
  diskFails = true;
  sizes = {};
  await sampleTeamUsage(later(2));
  assert.deepEqual(await trafficOf("prj_web", later(2)), [15, 0]);
  // A disk that could not be read keeps its last value.
  assert.equal((await usageOf("prj_web", later(2))).diskBytes, GIB);
});

test("after a Deplo move the month goes on from a baseline", async () => {
  capabilities = PER_APP;
  await quota({ diskGb: 100 });
  // The month is copied, the last counters are not.
  await db.insert(workloadTraffic).values({
    teamId: TEAM_A,
    workloadId: "prj_web",
    month: "2026-12",
    bytesIn: 7,
    bytesOut: 9,
  });
  perApp = { srv_1: { prj_web: at(9e9, 9e9) } };
  await sampleTeamUsage(T0);
  assert.deepEqual(await trafficOf("prj_web", T0), [7, 9]);
  perApp = { srv_1: { prj_web: at(9e9 + 1, 9e9 + 2) } };
  await sampleTeamUsage(later(1));
  assert.deepEqual(await trafficOf("prj_web", later(1)), [8, 11]);
});

test("a deleted App is no longer asked for, and one that changes team starts from a baseline", async () => {
  capabilities = PER_APP;
  await quota({ diskGb: 100 });
  await seedTeamB(100);
  perApp = {
    srv_1: { prj_web: at(0, 0), db_pg: at(0, 0, "d1"), prj_b: at(0, 0, "b") },
  };
  await sampleTeamUsage(T0);
  perApp.srv_1!.prj_web = at(40, 0);
  await sampleTeamUsage(later(1));
  await db
    .update(appsTable)
    .set({ teamId: TEAM_B })
    .where(eq(appsTable.id, "prj_web"));
  await db.delete(appsTable).where(eq(appsTable.id, "prj_b"));
  bandwidth = [];
  perApp.srv_1!.prj_web = at(100, 0);
  await sampleTeamUsage(later(2));
  assert.deepEqual(
    new Set(bandwidth.map((b) => b.workloads.join())),
    new Set(["db_pg", "prj_web"]),
  );
  perApp.srv_1!.prj_web = at(101, 0);
  await sampleTeamUsage(later(3));
  const rows = await db
    .select()
    .from(workloadTraffic)
    .where(eq(workloadTraffic.workloadId, "prj_web"))
    .orderBy(workloadTraffic.teamId);
  assert.deepEqual(
    rows.map((r) => [r.teamId, r.bytesIn]),
    [
      [TEAM_A, 40],
      [TEAM_B, 1],
    ],
  );
  await assert.rejects(usageOf("prj_web", later(3)), { key: "apps.notFound" });
  await assert.rejects(usageOf("prj_b", later(3)), { key: "apps.notFound" });
});

test("a team deleted while it is measured leaves no row and no error", async () => {
  capabilities = PER_APP;
  await quota({ diskGb: 100 });
  perApp = { srv_1: { prj_web: at(0, 0), db_pg: at(0, 0, "d1") } };
  sizes = { [APP_VOLUME]: GIB };
  const warn = mock.method(console, "warn", () => {});
  meanwhile = () => db.delete(teamsTable).where(eq(teamsTable.id, TEAM_A));
  await sampleTeamUsage(T0);
  warn.mock.restore();
  assert.deepEqual(
    warn.mock.calls.map((c) => String(c.arguments[1])),
    [],
  );
  for (const table of [teamServerUsage, workloadTraffic, workloadServerUsage])
    assert.equal(await db.$count(table), 0);
});

test("the agent forgets the teams Deplo deleted, and only those", async () => {
  await quota({ diskGb: 100 });
  traffic = at(0, 0);
  await sampleTeamUsage(T0);
  gone = ["team_gone", TEAM_B];
  await sampleTeamUsage(T0);
  assert.deepEqual(gone, [TEAM_B]);
  gone = [];
});

test("an App nothing measured says null, never 0", async () => {
  await quota({ diskGb: 100 });
  const none = {
    cpuMillis: null,
    memoryBytes: null,
    diskBytes: null,
    trafficInBytes: null,
    trafficOutBytes: null,
    sampledAt: null,
  };
  assert.deepEqual(await usageOf("prj_web", T0), none);
  assert.deepEqual(await usageOf("prj_web", T0, "previous"), none);
});

test("readTeamUsage says what the kept backups weigh", async () => {
  await quota({ backupGb: 10 });
  await seedDestination(db, { id: "dst_1" });
  await seedRun(db, {
    id: "run_1",
    destinationId: "dst_1",
    databaseId: "db_pg",
    sizeBytes: 5,
    status: "success",
  });
  assert.equal((await readTeamUsage(TEAM_A, "current", T0)).backupBytes, 5);
  assert.equal((await readTeamUsage(TEAM_A, "previous", T0)).backupBytes, null);
});

test("an App given to another team is read there, whatever its old team left", async () => {
  await quota({ diskGb: 10 });
  await db.insert(teamWorkloadUsage).values({
    workloadId: "prj_web",
    teamId: TEAM_A,
    serverId: "srv_1",
    cpuMillis: 1,
    memoryBytes: 1,
    sampledAt: T0.toISOString(),
  });
  await db.delete(teamQuotas);
  await db
    .insert(teamQuotas)
    .values({ teamId: TEAM_B, updatedAt: T0.toISOString(), diskGb: 10 });
  await db
    .update(appsTable)
    .set({ teamId: TEAM_B })
    .where(eq(appsTable.id, "prj_web"));
  recordContainerSample({
    id: "prj_web",
    online: true,
    ts: later(5).getTime(),
    cpu: 150,
    memUsed: 1234,
    running: 1,
  } as Parameters<typeof recordContainerSample>[0]);
  await sampleTeamUsage(later(5));
  assert.deepEqual(
    (await db.select().from(teamWorkloadUsage)).map((r) => r.teamId),
    [TEAM_B],
  );
});
