import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { monitoringSettings } from "../../db/schema/control-plane/instance";
import { runWithIdentity } from "../../auth/request-context";
import { seedIdentity, TEAM_A, USER_1 } from "../identity-test-helpers";
import { seedServer, SERVER_1 } from "../app-graph-test-helpers";
import {
  getMonitoringSettings,
  isMetricsSavingEnabled,
  setSaveMetrics,
  __resetMonitoringSettingsMemo,
} from "./settings";
import {
  HISTORY_WINDOW_MS,
  clearMetricsHistory,
  getMetricsHistory,
  latestSampleTs,
  pruneMetricsHistoryTo,
  recordMetricsSample,
} from "../../monitoring/history";
import {
  __streamModes,
  reconcileMetricsStreams,
  stopMetricsStreams,
} from "../../monitoring/supervisor";
import type { ServerMetrics } from "./index";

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

const USER_VIEWER = "user_viewer";

beforeEach(async () => {
  await pg.exec(
    `truncate table monitoring_settings, activities, servers, users, teams restart identity cascade;`,
  );
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      {
        id: USER_VIEWER,
        teamId: TEAM_A,
        role: "viewer",
        capabilities: ["view"],
      },
    ],
  });
  await seedServer(db);
  clearMetricsHistory();
  __resetMonitoringSettingsMemo();
});

const asOwner = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

const asViewer = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_VIEWER, teamId: TEAM_A }, fn);

function sample(ts: number, over: Partial<ServerMetrics> = {}): ServerMetrics {
  return {
    serverId: SERVER_1,
    online: true,
    traefik: false,
    cpu: 10,
    cpuCores: 4,
    memUsed: 1,
    memTotal: 2,
    memPct: 50,
    memFree: 1,
    memCache: 0,
    diskUsed: 1,
    diskTotal: 2,
    diskPct: 50,
    netRx: 0,
    netTx: 0,
    load: [0.1, 0.2, 0.3],
    uptimeSec: 60,
    containers: 1,
    agentVersion: "1.0.0",
    expectedAgentVersion: "1.0.0",
    source: "cgroup2",
    ts,
    ...over,
  };
}

test("recordMetricsSample keeps online measurements, oldest first", () => {
  const t0 = Date.now() - 5000;
  recordMetricsSample(sample(t0));
  recordMetricsSample(sample(t0 + 1000));
  const hist = getMetricsHistory(SERVER_1);
  assert.deepEqual(
    hist.map((s) => s.ts),
    [t0, t0 + 1000],
  );
  assert.equal(latestSampleTs(SERVER_1), t0 + 1000);
});

test("offline snapshots are refused - a gap, never a zero", () => {
  recordMetricsSample(sample(Date.now(), { online: false }));
  assert.deepEqual(getMetricsHistory(SERVER_1), []);
});

test("a sample landing within the min gap of the last is dropped (two viewers)", () => {
  const t0 = Date.now() - 5000;
  recordMetricsSample(sample(t0));
  recordMetricsSample(sample(t0 + 100));
  recordMetricsSample(sample(t0 + 1000));
  assert.deepEqual(
    getMetricsHistory(SERVER_1).map((s) => s.ts),
    [t0, t0 + 1000],
  );
});

test("samples older than the window are evicted when a new one lands", () => {
  const now = Date.now();
  recordMetricsSample(sample(now - HISTORY_WINDOW_MS - 1000));
  recordMetricsSample(sample(now));
  assert.deepEqual(
    getMetricsHistory(SERVER_1).map((s) => s.ts),
    [now],
  );
});

test("pruneMetricsHistoryTo forgets servers not in the live fleet", () => {
  const t0 = Date.now();
  recordMetricsSample(sample(t0));
  recordMetricsSample(sample(t0, { serverId: "srv_gone" }));
  pruneMetricsHistoryTo(new Set([SERVER_1]));
  assert.equal(getMetricsHistory(SERVER_1).length, 1);
  assert.deepEqual(getMetricsHistory("srv_gone"), []);
});

test("missing row reads back as the default: saving ON", async () => {
  await asOwner(async () => {
    const s = await getMonitoringSettings();
    assert.equal(s.saveMetrics, true);
    assert.equal(s.updatedAt, null);
  });
  assert.equal((await db.select().from(monitoringSettings)).length, 0);
});

test("setSaveMetrics(false) persists, reads back, and drops the buffer", async () => {
  recordMetricsSample(sample(1_000_000));
  await asOwner(async () => {
    const s = await setSaveMetrics(false);
    assert.equal(s.saveMetrics, false);
    assert.ok(s.updatedAt);
    assert.equal((await getMonitoringSettings()).saveMetrics, false);
  });
  assert.deepEqual(getMetricsHistory(SERVER_1), []);
});

test("two writes upsert the one singleton row", async () => {
  await asOwner(async () => {
    await setSaveMetrics(false);
    await setSaveMetrics(true);
  });
  const rows = await db.select().from(monitoringSettings);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].saveMetrics, true);
});

test("a viewer without manage_monitoring cannot flip the switch", async () => {
  await asViewer(async () => {
    await assert.rejects(() => setSaveMetrics(false), /permission/i);
  });
  assert.equal((await db.select().from(monitoringSettings)).length, 0);
});

test("owning a team is not enough: the switch is instance-wide", async () => {
  await seedIdentity(db, {
    teams: [{ id: "team_own", slug: "own" }],
    users: [
      {
        id: "user_own",
        teamId: "team_own",
        role: "owner",
        isInstanceAdmin: false,
      },
    ],
  });
  await runWithIdentity({ userId: "user_own", teamId: "team_own" }, () =>
    assert.rejects(() => setSaveMetrics(false), /instance admin/i),
  );
  assert.equal((await db.select().from(monitoringSettings)).length, 0);
});

test("the poll-path memo is busted by a write", async () => {
  await asOwner(async () => {
    assert.equal(await isMetricsSavingEnabled(), true);
    await setSaveMetrics(false);
    assert.equal(await isMetricsSavingEnabled(), false);
  });
});

test("a reconcile starts no stream for a server with no enrolled agent", async () => {
  await reconcileMetricsStreams();
  assert.deepEqual(__streamModes(), {}, "no loop for an agentless server");
  assert.deepEqual(getMetricsHistory(SERVER_1), []);
  await stopMetricsStreams();
});
