import { test, before, after } from "node:test";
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
import { getServerDiskUsage } from "./disk-usage";

let db: TestDb;
let pg: PGlite;
let measured = 0;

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
  await seedDatabase(db, { id: "db_main", name: "main" });
  __setAgentConnectorForTest(
    async () =>
      ({
        hello: async () => ({ capabilities: [VOLUME_USAGE_CAPABILITY] }),
        volumeUsage: async () => {
          measured++;
          return new Map([[dbVolumeHostName("db-main"), 2048]]);
        },
        close: () => {},
      }) as unknown as AgentConnection,
  );
});

after(async () => {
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
