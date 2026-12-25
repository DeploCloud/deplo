import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import {
  teamServerUsage,
  teamTraffic,
  teamWorkloadUsage,
  workloadServerUsage,
  workloadTraffic,
} from "../../db/schema/control-plane/quotas";
import { nowIso } from "../../ids";
import { seedApp, seedServer } from "../app-graph-test-helpers";
import { seedDatabase, seedDestination, seedRun } from "../backup-test-helpers";
import { seedIdentity, TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { trafficMonth } from "../quotas/usage";
import { assertOnlyItsBadge, runner } from "./gate-test-helpers";
import { usageActions } from "./usage";

const SAMPLED = nowIso();
const run = runner(usageActions);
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
      { id: "user_b", teamId: TEAM_B, role: "owner" },
    ],
  });
  await seedServer(db);
  await seedApp(db, { id: "prj_web", slug: "web" });
  await seedApp(db, { id: "prj_new", slug: "new" });
  await seedApp(db, { id: "prj_theirs", slug: "theirs", teamId: TEAM_B });
  await seedDatabase(db, { id: "db_pg", name: "pg" });
  const on = { teamId: TEAM_A, serverId: "srv_1", sampledAt: SAMPLED };
  await db.insert(teamServerUsage).values({ ...on, diskBytes: 5000 });
  await db.insert(teamWorkloadUsage).values([
    { ...on, workloadId: "prj_web", cpuMillis: 100, memoryBytes: 700 },
    { ...on, workloadId: "db_pg", cpuMillis: 50, memoryBytes: 300 },
  ]);
  await db
    .insert(workloadServerUsage)
    .values({ ...on, workloadId: "prj_web", diskBytes: 900 });
  await db.insert(workloadTraffic).values({
    teamId: TEAM_A,
    workloadId: "prj_web",
    month: trafficMonth(new Date()),
    bytesIn: 3,
    bytesOut: 4,
  });
  const previous = new Date();
  previous.setUTCDate(0);
  await db.insert(teamTraffic).values([
    {
      teamId: TEAM_A,
      month: trafficMonth(new Date()),
      bytesIn: 1,
      bytesOut: 2,
    },
    { teamId: TEAM_A, month: trafficMonth(previous), bytesIn: 8, bytesOut: 9 },
  ]);
  await seedDestination(db, { id: "dst_1" });
  for (const [id, status] of [
    ["run_1", "success"],
    ["run_2", "success"],
    ["run_3", "failed"],
  ] as const)
    await seedRun(db, {
      id,
      status,
      destinationId: "dst_1",
      databaseId: "db_pg",
      sizeBytes: 4000,
    });
});

test("usage.read refuses whoever is not on its own badge", () =>
  assertOnlyItsBadge(usageActions, { admin: USER_1, teamId: TEAM_A }));

test("usage.read gives the team's numbers and the size of its backups", async () => {
  const { usage, ...rest } = await run("usage.read", { teamId: TEAM_A });
  assert.deepEqual(rest, {
    quota: null,
    backupBytes: 8000,
    appCount: 2,
    databaseCount: 1,
  });
  assert.deepEqual(
    [usage!.cpuMillis, usage!.memoryBytes, usage!.diskBytes],
    [150, 1000, 5000],
  );
  assert.deepEqual([usage!.trafficInBytes, usage!.trafficOutBytes], [1, 2]);
});

test("usage.read of the previous month has traffic and null for the rest", async () => {
  const { usage, backupBytes } = await run("usage.read", {
    teamId: TEAM_A,
    month: "previous",
  });
  assert.equal(backupBytes, null);
  assert.deepEqual(usage, {
    cpuMillis: null,
    memoryBytes: null,
    diskBytes: null,
    trafficInBytes: 8,
    trafficOutBytes: 9,
    sampledAt: null,
  });
});

test("usage.read with an App adds that App's own numbers, null where nothing measured it", async () => {
  const of = (appId: string, month?: "previous") =>
    run("usage.read", { teamId: TEAM_A, appId, month }).then((u) => u.app);
  const none = {
    cpuMillis: null,
    memoryBytes: null,
    diskBytes: null,
    trafficInBytes: null,
    trafficOutBytes: null,
    sampledAt: null,
  };
  assert.deepEqual(await of("prj_web"), {
    cpuMillis: 100,
    memoryBytes: 700,
    diskBytes: 900,
    trafficInBytes: 3,
    trafficOutBytes: 4,
    sampledAt: SAMPLED,
  });
  assert.deepEqual(await of("prj_web", "previous"), none);
  assert.deepEqual(await of("prj_new"), none);
  await assert.rejects(
    of("prj_theirs"),
    (e: { key?: string }) => e.key === "apps.notFound",
  );
});
