import { test, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { runWithIdentity } from "../../auth/request-context";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { VOLUME_USAGE_CAPABILITY } from "../../infra/agent-client/hello-capabilities";
import { seedIdentity, TEAM_A, TEAM_B } from "../identity-test-helpers";
import { seedServer, SERVER_1 } from "../app-graph-test-helpers";
import { seedDatabase } from "../backup-test-helpers";
import { dbVolumeHostName } from "../databases/stack";
import { getServerDiskUsage, type ServerDiskUsage } from "./disk-usage";

let db: TestDb;
let pg: PGlite;
let measured = 0;
let usage: () => Promise<Map<string, number>> = async () =>
  new Map([[dbVolumeHostName("db-main"), 2048]]);

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  await seedIdentity(db, {
    users: [
      { id: "u_alpha", teamId: TEAM_A, role: "owner", isInstanceAdmin: true },
      { id: "u_beta", teamId: TEAM_B, role: "owner", isInstanceAdmin: true },
    ],
  });
  await seedServer(db);
  await seedServer(db, "srv_empty");
  await seedDatabase(db, { id: "db_main", name: "main" });
  __setAgentConnectorForTest(
    async () =>
      ({
        hello: async () => ({ capabilities: [VOLUME_USAGE_CAPABILITY] }),
        volumeUsage: async () => {
          measured++;
          return usage();
        },
        close: () => {},
      }) as unknown as AgentConnection,
  );
});

after(async () => {
  mock.restoreAll();
  __setAgentConnectorForTest();
  __resetTestDb();
  await pg.close();
});

test("one measurement serves every admin, each with the links of their own teams", async () => {
  const alpha = await runWithIdentity(
    { userId: "u_alpha", teamId: TEAM_A },
    () => getServerDiskUsage(SERVER_1),
  );
  const beta = await runWithIdentity({ userId: "u_beta", teamId: TEAM_B }, () =>
    getServerDiskUsage(SERVER_1),
  );
  assert.equal(measured, 1);
  assert.equal(alpha?.workloads[0]?.bytes, 2048);
  assert.equal(alpha?.workloads[0]?.href, "/alpha/storage/databases/db_main");
  assert.equal(beta?.workloads[0]?.bytes, 2048);
  assert.equal(beta?.workloads[0]?.href, null);
});

test("an old measurement answers at once while a newer one runs", async () => {
  const admin = { userId: "u_alpha", teamId: TEAM_A };
  let land!: (bytes: Map<string, number>) => void;
  const landed = new Promise<Map<string, number>>((ok) => (land = ok));
  usage = () => landed;
  const real = Date.now();
  mock.method(Date, "now", () => real + 6 * 60_000);

  const stale = await runWithIdentity(admin, () =>
    getServerDiskUsage(SERVER_1),
  );
  assert.equal(stale?.workloads[0]?.bytes, 2048);
  assert.equal(stale?.refreshing, true);

  land(new Map([[dbVolumeHostName("db-main"), 4096]]));
  let fresh: ServerDiskUsage | null = stale;
  for (let i = 0; i < 100 && fresh?.refreshing; i++) {
    await new Promise((r) => setTimeout(r, 10));
    fresh = await runWithIdentity(admin, () => getServerDiskUsage(SERVER_1));
  }
  assert.equal(fresh?.workloads[0]?.bytes, 4096);
  assert.equal(fresh?.refreshing, false);
  assert.equal(measured, 2);
});

test("a server with no volume answers an empty list, without asking its agent", async () => {
  const before = measured;
  const usage = await runWithIdentity(
    { userId: "u_alpha", teamId: TEAM_A },
    () => getServerDiskUsage("srv_empty"),
  );
  assert.deepEqual(usage?.workloads, []);
  assert.ok(usage?.measuredAt);
  assert.equal(measured, before);
});
