import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { ipAssignments } from "../../db/schema/control-plane/network";
import { decryptSecret } from "../../crypto";
import { runWithIdentity } from "../../auth/request-context";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { seedIdentity, TEAM_A, USER_1 } from "../identity-test-helpers";
import { seedServer, SERVER_1 } from "../app-graph-test-helpers";
import { seedDatabase } from "../backup-test-helpers";
import { assembleDatabase } from "../backups/rows";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { mountsFor } from "../databases/rows";
import { teardownDatabaseStack } from "../databases/stack";
import { updateDatabase } from "../databases/server-move";

const SERVER_2 = "srv_2";
const ON_1 = "203.0.113.31";
const ON_2 = "203.0.113.32";
const PROFILE = Symbol.for("deplo.instance-profile");

let db: TestDb;
let pg: PGlite;
let rerouted: { server: string; yaml: string }[] = [];
let destroyFails = false;

function fakeAgent(server: string): AgentConnection {
  return new Proxy({} as AgentConnection, {
    get: (_t, m) => {
      if (m === "then") return undefined;
      if (m === "close") return () => {};
      if (m === "checkPort") return async () => ({ available: true });
      if (m === "listInstances") return async () => [];
      if (m === "exportVolume")
        return () =>
          (async function* () {
            yield gzipSync(Buffer.alloc(1024));
          })();
      if (m === "destroyStack")
        return async () => {
          const ok = !destroyFails;
          destroyFails = false;
          return { ok, error: ok ? "" : "disk busy" };
        };
      if (m === "reroute")
        return async (req: { composeYaml: string }) => {
          rerouted.push({ server, yaml: req.composeYaml });
          return { ok: true, error: "" };
        };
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
  delete (globalThis as Record<symbol, unknown>)[PROFILE];
  await pg.exec(
    `truncate table databases, pending_teardowns, ip_assignments, servers, users, teams restart identity cascade;`,
  );
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  await pg.exec(
    `update users set can_expose_ports = true where id = '${USER_1}'`,
  );
  await seedServer(db, SERVER_1, { provisioned: true });
  await seedServer(db, SERVER_2, { provisioned: true });
  await seedDatabase(db, {
    id: "db_main",
    name: "main",
    serverId: SERVER_1,
    exposedPublicly: true,
    exposedPort: 25432,
  });
  rerouted = [];
  destroyFails = false;
  __setAgentConnectorForTest(async (id) => fakeAgent(id));
});

const hold = (serverId: string, address: string) =>
  db.insert(ipAssignments).values({
    id: `ipa_${address}`,
    serverId,
    address,
    teamId: TEAM_A,
    teamName: "Team A",
    assignedBy: "staff",
    assignedAt: "2026-12-25T00:00:00.000Z",
  });
const asOwner = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);
const connectionString = async () => {
  const [row] = (
    await pg.query(
      `select connection_string_enc from databases where id = 'db_main'`,
    )
  ).rows as { connection_string_enc: string }[];
  return decryptSecret(row!.connection_string_enc);
};

test("a database moved to another server publishes on the team's address there, and says so", async () => {
  await hold(SERVER_1, ON_1);
  await hold(SERVER_2, ON_2);
  await asOwner(() =>
    updateDatabase("db_main", {
      serverId: SERVER_2,
      exposedPublicly: true,
      exposedPort: 25432,
    }),
  );
  const there = rerouted.find((r) => r.server === SERVER_2);
  assert.ok(there?.yaml.includes(`${ON_2}:25432`), there?.yaml);
  assert.ok(!there?.yaml.includes(ON_1), "never the old server's address");
  assert.match(await connectionString(), new RegExp(`@${ON_2}:25432/`));
});

test("standard profile: with no address the connection string keeps the server's host", async () => {
  await asOwner(() =>
    updateDatabase("db_main", {
      serverId: SERVER_2,
      exposedPublicly: true,
      exposedPort: 25432,
    }),
  );
  const [server] = (
    await pg.query(`select host from servers where id = '${SERVER_2}'`)
  ).rows as { host: string }[];
  assert.match(await connectionString(), new RegExp(`@${server!.host}:25432/`));
});

test("hosting: a database left public after its address went is still torn down", async () => {
  (globalThis as Record<symbol, unknown>)[PROFILE] = "hosting";
  destroyFails = true;
  const [row] = await db
    .select()
    .from(databasesTable)
    .where(eq(databasesTable.id, "db_main"));
  const cur = assembleDatabase(row!, await mountsFor("db_main"))!;
  assert.equal(await teardownDatabaseStack(cur), null);
  assert.equal(rerouted.length, 1, "healed once, then torn down");
  assert.ok(!rerouted[0]!.yaml.includes("25432"), "the heal publishes nothing");
});

test("hosting: making a database public needs the team's address on its server", async () => {
  (globalThis as Record<symbol, unknown>)[PROFILE] = "hosting";
  await pg.exec(
    `update databases set exposed_publicly = false, exposed_port = null`,
  );
  await hold(SERVER_2, ON_2);
  await assert.rejects(
    asOwner(() =>
      updateDatabase("db_main", { exposedPublicly: true, exposedPort: 25433 }),
    ),
    (e: unknown) =>
      (e as { key?: string }).key === "databases.port.needsDedicatedIp",
  );
  await hold(SERVER_1, ON_1);
  await asOwner(() =>
    updateDatabase("db_main", { exposedPublicly: true, exposedPort: 25433 }),
  );
  assert.ok(rerouted.at(-1)?.yaml.includes(`${ON_1}:25433`));
});
