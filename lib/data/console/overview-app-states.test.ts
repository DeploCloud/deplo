import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { currentIdentity, runWithIdentity } from "../../auth/request-context";
import { seedIdentity, TEAM_A, TEAM_B } from "../identity-test-helpers";
import { seedApp, seedServer } from "../app-graph-test-helpers";
import { loadOverviewAppStates } from "./overview-app-states";
import type { AppRuntime } from "./runtime";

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
  await seedIdentity(db, {
    users: [
      { id: "u_a", teamId: TEAM_A, role: "owner" },
      { id: "u_b", teamId: TEAM_B, role: "owner" },
    ],
  });
  await seedServer(db);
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
