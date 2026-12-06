import { describe, test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { apps as appsTable } from "../db/schema/control-plane/apps";
import { activities } from "../db/schema/control-plane/activity";
import {
  deploymentLogs,
  deployments as deploymentsTable,
} from "../db/schema/control-plane/deployments";
import { instanceSettings } from "../db/schema/control-plane/instance";
import {
  seedIdentity,
  TRUNCATE_IDENTITY,
  TEAM_A,
} from "./identity-test-helpers";
import {
  seedServer,
  seedApp,
  seedDeployment,
  TRUNCATE_PROJECT_GRAPH,
} from "./app-graph-test-helpers";
import { MAX_ROLLBACK_KEEP } from "../types/app";
import { sweepOldHistory } from "./history-retention";

describe("history retention", () => {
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
    await pg.exec(TRUNCATE_PROJECT_GRAPH);
    await pg.exec("truncate table activities restart identity cascade;");
    await pg.exec(TRUNCATE_IDENTITY);
    await seedIdentity(db);
    await seedServer(db);
    await db.insert(instanceSettings).values({
      id: "default",
      deploymentsKept: 10,
      activityKeepDays: 30,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
  });

  const at = (i: number) => new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString();
  const id = (i: number) => `dep_${String(i).padStart(2, "0")}`;

  test("keeps the newest deployments of each App and every one still in use", async () => {
    const APP = await seedApp(db, { id: "prj_web" });
    for (let i = 0; i < 40; i++)
      await seedDeployment(db, {
        id: id(i),
        appId: APP,
        createdAt: at(i),
        status: i === 3 ? "building" : i === 5 || i === 6 ? "ready" : "error",
        rollbackOf: i === 38 ? id(1) : null,
      });
    await db
      .update(deploymentsTable)
      .set({ status: "queued" })
      .where(eq(deploymentsTable.id, id(38)));
    await db
      .update(appsTable)
      .set({ latestDeploymentId: id(2) })
      .where(eq(appsTable.id, APP));
    await db.insert(deploymentLogs).values({
      deploymentId: id(4),
      ts: at(4),
      level: "info",
      text: "old",
    });

    await sweepOldHistory();

    const left = (
      await db.select({ id: deploymentsTable.id }).from(deploymentsTable)
    )
      .map((r) => r.id)
      .sort();
    const newest = Array.from({ length: 10 }, (_, i) => id(30 + i));
    // 1: a queued rollback's target, 2: the App's pointer, 3: building, 5 and 6: rollback targets.
    assert.deepEqual(left, [1, 2, 3, 5, 6].map(id).concat(newest));
    assert.equal((await db.select().from(deploymentLogs)).length, 0);
  });

  test("rollback targets past the rollback ceiling go too", async () => {
    const APP = await seedApp(db, { id: "prj_api" });
    const total = MAX_ROLLBACK_KEEP + 1 + 15;
    for (let i = 0; i < total; i++)
      await seedDeployment(db, { id: id(i), appId: APP, createdAt: at(i) });

    await sweepOldHistory();

    const left = await db
      .select({ id: deploymentsTable.id })
      .from(deploymentsTable);
    assert.equal(left.length, MAX_ROLLBACK_KEEP + 1);
  });

  test("drops Activity older than the age it is kept for", async () => {
    const entry = (n: string, createdAt: string) => ({
      id: n,
      teamId: TEAM_A,
      type: "app",
      message: n,
      actor: "Owner",
      createdAt,
    });
    await db
      .insert(activities)
      .values([
        entry("act_old", "2026-01-01T00:00:00.000Z"),
        entry("act_new", "2026-02-20T00:00:00.000Z"),
      ]);

    await sweepOldHistory(new Date("2026-03-01T00:00:00.000Z"));

    const left = await db.select({ id: activities.id }).from(activities);
    assert.deepEqual(
      left.map((r) => r.id),
      ["act_new"],
    );
  });
});
