import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";
import { gzipSync } from "node:zlib";
import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { runWithIdentity } from "../../auth/request-context";
import { databases } from "../../db/schema/control-plane/databases";
import { environments } from "../../db/schema/control-plane/projects";
import { pendingTeardowns } from "../../db/schema/control-plane/deployments";
import {
  deploMovePauses,
  deploMoves,
} from "../../db/schema/control-plane/deplo-move";
import { applyTeamSuspension } from "../team-lifecycle/suspension";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import {
  admitLink,
  doorClosed,
  doorOpened,
  linkEnded,
  linkGeneration,
  type AgentLink,
} from "../../infra/agent-link/registry";
import { seedIdentity, TEAM_A, USER_1 } from "../identity-test-helpers";
import { seedProject } from "../tokens/tokens-test-helpers";
import { seedServer, SERVER_1 } from "../app-graph-test-helpers";
import { seedDatabase } from "../backup-test-helpers";
import { dbVolumeHostName } from "./stack";
import { deleteDatabase, setDatabaseRunning } from "./lifecycle";
import { moveDatabaseToEnvironment } from "./environment-move";
import {
  relocateDatabaseOffServer,
  startAfterCutMoves,
  updateDatabase,
} from "./server-move";

let db: TestDb;
let pg: PGlite;
const SERVER_2 = "srv_2";

// The old server: its copy can fail and its restart be refused; its teardown always is. Its volume is empty.
const old = { copyFails: false, starts: true, stopDrops: false };
let started: string[] = [];
let stopped: string[] = [];
let log: string[] = [];
let midMove: (() => Promise<unknown>) | null = null;
let midCopy: (() => Promise<unknown>) | null = null;
let midStart: (() => Promise<unknown>) | null = null;

function fakeAgent(id: string): AgentConnection {
  const isOld = id === SERVER_1;
  return new Proxy({} as AgentConnection, {
    get: (_t, m) => {
      if (m === "then") return undefined;
      if (m === "close") return () => {};
      if (m === "exportVolume")
        return () =>
          (async function* () {
            await midCopy?.();
            if (old.copyFails) throw new Error("the link dropped");
            yield gzipSync(Buffer.alloc(1024));
          })();
      if (m === "startStack")
        return async () => {
          started.push(id);
          await midStart?.();
          log.push(`started ${id}`);
          return { ok: !isOld || old.starts, error: "no room" };
        };
      if (m === "stopStack")
        return async () => {
          if (isOld && old.stopDrops) throw new Error("the link dropped");
          stopped.push(id);
          log.push(`stopped ${id}`);
          return { ok: true, error: "" };
        };
      if (m === "destroyStack")
        return async () => {
          log.push(`destroyed ${id}`);
          return { ok: !isOld, error: "disk busy" };
        };
      if (m === "reroute")
        return async () => {
          log.push(`rerouted ${id}`);
          await midMove?.();
          return { ok: true, error: "" };
        };
      if (m === "listInstances")
        return async () => (isOld ? [{ name: "db-main" }] : []);
      return async () => ({ ok: true, error: "", available: true });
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
    `truncate table databases, projects, suspension_running, activities, pending_teardowns, servers, users, teams restart identity cascade;`,
  );
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  await seedServer(db, SERVER_1, { provisioned: true });
  await seedServer(db, SERVER_2, { provisioned: true });
  await seedDatabase(db, { id: "db_main", name: "main", serverId: SERVER_1 });
  Object.assign(old, { copyFails: false, starts: true, stopDrops: false });
  midMove = midCopy = midStart = null;
  started = [];
  stopped = [];
  log = [];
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

test("a link that drops while the old database stops starts it again where it was", async () => {
  old.stopDrops = true;
  await assert.rejects(move(), /rolled back/);
  assert.deepEqual(started, [SERVER_1]);
  assert.ok(log.includes(`destroyed ${SERVER_2}`), log.join(", "));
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

test("a suspended team's database moved off a server stays stopped on the new one", async () => {
  await relocateDatabaseOffServer("db_main", SERVER_2, "staff", "removal");
  assert.deepEqual(started, [SERVER_2], "a team that is not suspended");

  await pg.query(`update databases set server_id = $1`, [SERVER_1]);
  await pg.query(`update teams set suspended_at = now() where id = $1`, [
    TEAM_A,
  ]);
  started = [];
  await relocateDatabaseOffServer("db_main", SERVER_2, "staff", "removal");
  assert.deepEqual(started, []);
  const [row] = (
    await pg.query(`select server_id from databases where id = 'db_main'`)
  ).rows as { server_id: string }[];
  assert.equal(row!.server_id, SERVER_2);
});

test("a suspension that arrives while a database moves leaves it stopped", async () => {
  const suspend = () => applyTeamSuspension(TEAM_A, { actor: "staff" });
  midCopy = suspend;
  await move();
  assert.deepEqual(started, [], "during the copy");

  await pg.exec(`update teams set suspended_at = null;
    truncate table suspension_running;
    update databases set server_id = '${SERVER_1}', status = 'running';`);
  midCopy = null;
  midStart = suspend;
  stopped = [];
  await move();
  assert.deepEqual(started, [SERVER_2]);
  assert.equal(stopped.at(-1), SERVER_2, "while it starts on the new server");

  await pg.exec(`update teams set suspended_at = null;
    truncate table suspension_running;
    update databases set server_id = '${SERVER_1}', status = 'running';`);
  old.copyFails = true;
  midStart = null;
  midCopy = suspend;
  started = [];
  await assert.rejects(move(), /rolled back/);
  assert.deepEqual(started, [], "when the copy fails too");
});

test("a suspension that arrives while a failed move starts the old copy again leaves it stopped", async () => {
  old.copyFails = true;
  midStart = () => applyTeamSuspension(TEAM_A, { actor: "staff" });
  await assert.rejects(move(), /rolled back/);
  assert.equal(log.at(-1), `stopped ${SERVER_1}`, log.join());
});

test("a stopped database moves without being turned on", async () => {
  await pg.exec(`update databases set status = 'stopped'`);
  await move();
  assert.deepEqual(started, []);
  await pg.exec(`update databases set server_id = '${SERVER_1}'`);
  old.copyFails = true;
  await assert.rejects(move(), /rolled back/);
  assert.deepEqual(started, [], "when the copy fails too");
});

// The second one used to copy from the old server again, over the data that had just arrived.
test("a move or an edit asked while the database moves leaves the moved copy alone", async () => {
  const [first, again, edit] = await Promise.allSettled([
    move(),
    move(),
    runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
      updateDatabase("db_main", { exposedPublicly: true, exposedPort: 25432 }),
    ),
  ]);
  assert.equal(first.status, "fulfilled");
  assert.match(String((again as PromiseRejectedResult).reason), /just moved/);
  assert.match(String((edit as PromiseRejectedResult).reason), /just moved/);
  assert.equal(stopped.filter((s) => s === SERVER_2).length, 1);
  const [row] = (
    await pg.query(`select server_id from databases where id = 'db_main'`)
  ).rows as { server_id: string }[];
  assert.equal(row!.server_id, SERVER_2);
});

// Applied at once, it used to start the old copy while its files were being read.
test("a change of environment waits for the move", async () => {
  await seedProject(db, "prc_1", TEAM_A, "Shop");
  await db.insert(environments).values({
    id: "environ_1",
    projectId: "prc_1",
    name: "production",
    slug: "production",
    kind: "production",
    position: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  let toEnvironment: Promise<void> | undefined;
  midCopy = async () => {
    toEnvironment = runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
      moveDatabaseToEnvironment("db_main", "environ_1"),
    );
    await Promise.race([toEnvironment, setTimeout(100)]);
  };
  await move();
  await toEnvironment;
  const [row] = await db.select().from(databases);
  assert.equal(row!.serverId, SERVER_2);
  assert.equal(row!.environmentId, "environ_1");
  assert.deepEqual(
    log.filter((l) => l.startsWith("rerouted")),
    [`rerouted ${SERVER_2}`, `rerouted ${SERVER_2}`],
    log.join(),
  );
});

// They used to reach the server it had left: a delete reported done kept the data on the new one.
test("a stop or a delete asked while the database moves follows it", async () => {
  const as = <T>(fn: () => Promise<T>) =>
    runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);
  let asked: Promise<void> | undefined;
  midCopy = async () => {
    asked = as(() => setDatabaseRunning("db_main", false));
  };
  await move();
  await asked;
  assert.equal(stopped.at(-1), SERVER_2);

  await pg.exec(
    `update databases set server_id = '${SERVER_1}', status = 'running'`,
  );
  log = [];
  midCopy = async () => {
    asked = as(() => deleteDatabase("db_main"));
  };
  await move();
  await asked;
  assert.equal(log.at(-1), `destroyed ${SERVER_2}`, log.join());
  assert.equal((await db.select().from(databases)).length, 0);
});

test("a database lent to a copy of this Deplo is not started by an edit", async () => {
  await db.insert(deploMoves).values({
    id: "mv_1",
    side: "source",
    state: "copying",
    startedBy: "u",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  await db.insert(deploMovePauses).values({
    moveId: "mv_1",
    kind: "database",
    workloadId: "db_main",
    serverId: SERVER_1,
    stack: "db-main",
    wasRunning: true,
    leaseUntil: new Date(Date.now() + 3_600_000).toISOString(),
  });
  let rerouted = false;
  midMove = async () => (rerouted = true);
  await assert.rejects(
    runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
      updateDatabase("db_main", { exposedPublicly: true, exposedPort: 25432 }),
    ),
    /main/,
  );
  await pg.exec(`truncate table deplo_moves cascade`);
  assert.equal(rerouted, false);
});

test("a database whose move a restart cut runs again on its server, one stopped by hand does not", async () => {
  await seedDatabase(db, { id: "db_hand", name: "hand", serverId: SERVER_1 });
  await seedDatabase(db, { id: "db_up", name: "up", serverId: SERVER_1 });
  const stacks: Record<string, string[]> = {
    [SERVER_1]: ["db_main", "db_hand", "db_up"],
    [SERVER_2]: ["db_main"],
  };
  const startedKeys: string[] = [];
  __setAgentConnectorForTest(
    async (server) =>
      ({
        listInstances: async (id: string) =>
          stacks[server]!.includes(id)
            ? [{ name: id, running: id === "db_up", state: "exited" }]
            : [],
        startStack: async (key: string) => {
          startedKeys.push(`${server} ${key}`);
          return { ok: true, error: "" };
        },
        close() {},
      }) as unknown as AgentConnection,
  );
  assert.deepEqual(await startAfterCutMoves(), ["db_main"]);
  assert.deepEqual(startedKeys, [`${SERVER_1} db-main`]);
  await pg.exec(`update teams set suspended_at = now()`);
  assert.deepEqual(await startAfterCutMoves(), []);
});

test("a cut move is undone once its servers have linked again", async () => {
  const linked = new Set<string>();
  __setAgentConnectorForTest(async (server) => {
    if (!linked.has(server)) throw new Error("not linked yet");
    return {
      listInstances: async (id: string) => [
        { name: id, running: false, state: "exited" },
      ],
      startStack: async () => ({ ok: true, error: "" }),
      close() {},
    } as unknown as AgentConnection;
  });
  doorOpened();
  try {
    const undone = startAfterCutMoves();
    await setTimeout(20);
    for (const id of [SERVER_1, SERVER_2]) {
      linked.add(id);
      const link: AgentLink = {
        serverId: id,
        close: () => linkEnded(link, "closed"),
      } as unknown as AgentLink;
      admitLink(link, linkGeneration(id));
    }
    assert.deepEqual(await undone, ["db_main"]);
  } finally {
    doorClosed();
  }
});
