import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { currentIdentity, runWithIdentity } from "../../auth/request-context";
import { seedIdentity, TEAM_A, TEAM_B } from "../identity-test-helpers";
import { seedApp, seedServer } from "../app-graph-test-helpers";
import { eq } from "drizzle-orm";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import {
  clearContainerHistory,
  recordContainerSample,
} from "../../monitoring/container-history";
import type { ContainerMetricsSample } from "../container-metrics";
import { loadOverviewAppStates } from "./overview-app-states";
import type { AppRuntime } from "./runtime";

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  await seedIdentity(db, {
    users: [
      { id: "u_a", teamId: TEAM_A, role: "owner" },
      { id: "u_b", teamId: TEAM_B, role: "owner" },
    ],
  });
  await seedServer(db);
});
after(async () => {
  clearContainerHistory();
  __resetTestDb();
  await pg.close();
});

const RUNTIME: AppRuntime = {
  total: 1,
  running: 1,
  restarting: 0,
  unhealthy: 0,
  missing: [],
  containers: [],
  unreachable: false,
};

test("a queued probe runs as the request that asked, whoever frees its slot", async () => {
  const theirs = ["b1", "b2", "b3", "b4", "b5"].map((s) => `prj_ovl_${s}`);
  for (const id of theirs) await seedApp(db, { id, slug: id, teamId: TEAM_B });
  await seedApp(db, { id: "prj_ovl_a1", slug: "ovl-a1", teamId: TEAM_A });

  const askedAs = new Map<string, string | undefined>();
  const gates: (() => void)[] = [];
  const probe = (appId: string) => {
    askedAs.set(appId, currentIdentity()?.teamId);
    return new Promise<AppRuntime>((resolve) =>
      gates.push(() => resolve(RUNTIME)),
    );
  };

  // Team B fills every slot and queues one more; team A's App waits behind it.
  await runWithIdentity({ userId: "u_b", teamId: TEAM_B }, () =>
    loadOverviewAppStates(theirs, probe),
  );
  await runWithIdentity({ userId: "u_a", teamId: TEAM_A }, () =>
    loadOverviewAppStates(["prj_ovl_a1"], probe),
  );
  while (!askedAs.has("prj_ovl_a1") && gates.length > 0) {
    gates.shift()!();
    await new Promise((r) => setImmediate(r));
  }
  for (const open of gates) open();

  assert.equal(askedAs.get("prj_ovl_a1"), TEAM_A);
});

test("a sample from before the App last changed does not stand for it", async () => {
  const id = "prj_ovl_started";
  await seedApp(db, { id, slug: "ovl-started", teamId: TEAM_A });
  const started = Date.now() - 1_000;
  await db
    .update(appsTable)
    .set({ updatedAt: new Date(started).toISOString() })
    .where(eq(appsTable.id, id));
  const sample = (ts: number, running: number): ContainerMetricsSample => ({
    id,
    online: true,
    ts,
    cpu: 0,
    memUsed: 0,
    memLimit: 0,
    memPct: 0,
    netRx: 0,
    netTx: 0,
    blockRead: 0,
    blockWrite: 0,
    pids: 0,
    running,
    containers: 2,
    hostCores: 1,
  });
  const read = () =>
    runWithIdentity({ userId: "u_a", teamId: TEAM_A }, () =>
      loadOverviewAppStates([id], async () => RUNTIME),
    );

  // Read while it was stopped: nothing running, which is not what a fresh start is.
  recordContainerSample(sample(started - 500, 0));
  assert.equal((await read())[0].runtime?.running ?? null, null);

  recordContainerSample(sample(started + 500, 2));
  assert.equal((await read())[0].runtime?.running, 2);
});

test("a page of more than 1000 Apps still gets its states", async () => {
  await seedApp(db, { id: "prj_ovl_many", slug: "ovl-many", teamId: TEAM_A });
  await seedApp(db, { id: "prj_ovl_left", slug: "ovl-left", teamId: TEAM_A });
  const ids = Array.from({ length: 1_200 }, (_, i) => `prj_gone_${i}`);
  const states = await runWithIdentity({ userId: "u_a", teamId: TEAM_A }, () =>
    loadOverviewAppStates([...ids, "prj_ovl_many"], async () => RUNTIME),
  );
  assert.deepEqual(
    states.map((s) => s.appId),
    ["prj_ovl_many"],
  );
});
