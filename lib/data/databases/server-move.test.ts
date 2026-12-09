import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { runWithIdentity } from "../../auth/request-context";
import { pendingTeardowns } from "../../db/schema/control-plane/deployments";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { seedIdentity, TEAM_A, USER_1 } from "../identity-test-helpers";
import { seedServer, SERVER_1 } from "../app-graph-test-helpers";
import { seedDatabase } from "../backup-test-helpers";
import { dbVolumeHostName } from "./stack";
import { updateDatabase } from "./server-move";

let db: TestDb;
let pg: PGlite;
const SERVER_2 = "srv_2";

// The old server: its copy can fail and its restart be refused; its teardown always is. Its volume is empty.
const old = { copyFails: false, starts: true };
let midMove: (() => Promise<unknown>) | null = null;

function fakeAgent(id: string): AgentConnection {
  const isOld = id === SERVER_1;
  return new Proxy({} as AgentConnection, {
    get: (_t, m) => {
      if (m === "then") return undefined;
      if (m === "close") return () => {};
      if (m === "exportVolume")
        return () =>
          (async function* () {
            if (old.copyFails) throw new Error("the link dropped");
            yield gzipSync(Buffer.alloc(1024));
          })();
      if (m === "startStack")
        return async () => ({ ok: !isOld || old.starts, error: "no room" });
      if (m === "destroyStack")
        return async () => ({ ok: !isOld, error: "disk busy" });
      if (m === "reroute")
        return async () => {
          await midMove?.();
          return { ok: true, error: "" };
        };
      if (m === "listInstances")
        return async () => (isOld ? [{ name: "db-main" }] : []);
      return async () => ({ ok: true, error: "" });
    },
  });
}

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __setAgentConnectorForTest();
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(
    `truncate table databases, pending_teardowns, servers, users, teams restart identity cascade;`,
  );
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  await seedServer(db, SERVER_1, { provisioned: true });
  await seedServer(db, SERVER_2, { provisioned: true });
  await seedDatabase(db, { id: "db_main", name: "main", serverId: SERVER_1 });
  Object.assign(old, { copyFails: false, starts: true });
  midMove = null;
  __setAgentConnectorForTest(async (id) => fakeAgent(id));
});

const move = () =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    updateDatabase("db_main", { exposedPublicly: false, serverId: SERVER_2 }),
  );

test("a rolled-back move says so when the database did not start again", async () => {
  Object.assign(old, { copyFails: true, starts: false });
  await assert.rejects(move(), /rolled back.*did not start there: press Start/);
});

// The old server holds a full copy of the data: one that does not answer keeps it queued, never left behind.
test("the old copy is queued for removal when its server refuses it", async () => {
  await move();
  const rows = await db.select().from(pendingTeardowns);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].serverId, SERVER_1);
  assert.equal(rows[0].deployKey, "db-main");
  assert.deepEqual(JSON.parse(rows[0].reclaimVolumes), [
    dbVolumeHostName("db-main"),
  ]);
});

test("a revoke that lands mid-move wins, and the database stays where it was", async () => {
  midMove = () =>
    pg.query(`update servers set all_teams = false where id = $1`, [SERVER_2]);
  await assert.rejects(move(), /isn't available to this team/);
  const [row] = (
    await pg.query(`select server_id from databases where id = 'db_main'`)
  ).rows as { server_id: string }[];
  assert.equal(row!.server_id, SERVER_1);
});
