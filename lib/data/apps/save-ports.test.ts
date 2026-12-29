import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

process.env.DEPLO_DATA_DIR = mkdtempSync(join(tmpdir(), "deplo-pg-"));

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { runWithIdentity } from "../../auth/request-context";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { seedIdentity, TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import {
  seedServer,
  seedApp,
  SERVER_1,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";
import { setAppPorts } from "./ports";
import { loadAppGraph } from "../app-graph-load";

let db: TestDb;
let pg: PGlite;

const USER_3 = "user_3";

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: "user_2", teamId: TEAM_B, role: "owner" },
      {
        id: USER_3,
        teamId: TEAM_A,
        role: "member",
        isInstanceAdmin: false,
        capabilities: ["view", "configure_apps"],
      },
    ],
  });
  await seedServer(db);
});

const asOwner = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);
const asMember = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_3, teamId: TEAM_A }, fn);

const port = (published: number, target: number, protocol = "tcp") => ({
  id: "",
  published,
  target,
  protocol: protocol as "tcp" | "udp",
});

test("a published port is saved, ordered, and read back", async () => {
  await seedApp(db, { id: "prj_1", teamId: TEAM_A });
  await asOwner(() =>
    setAppPorts("prj_1", [port(16379, 6379), port(25565, 25565, "udp")]),
  );

  const app = await loadAppGraph("prj_1");
  assert.deepEqual(
    app?.ports?.map((p) => `${p.published}:${p.target}/${p.protocol}`),
    ["16379:6379/tcp", "25565:25565/udp"],
  );
  assert.ok(app!.ports![0].id.startsWith("prt_"));
});

test("saving an empty set clears them", async () => {
  await seedApp(db, { id: "prj_1", teamId: TEAM_A });
  await asOwner(() => setAppPorts("prj_1", [port(16379, 6379)]));
  await asOwner(() => setAppPorts("prj_1", []));
  assert.equal((await loadAppGraph("prj_1"))?.ports, null);
});

test("publishing a port needs the grant; clearing them does not", async () => {
  await seedApp(db, { id: "prj_1", teamId: TEAM_A });
  await assert.rejects(
    () => asMember(() => setAppPorts("prj_1", [port(16379, 6379)])),
    /permission to publish ports/,
  );
  await asMember(() => setAppPorts("prj_1", []));
});

test("a privileged port and a duplicate are both refused", async () => {
  await seedApp(db, { id: "prj_1", teamId: TEAM_A });
  await assert.rejects(
    () => asOwner(() => setAppPorts("prj_1", [port(80, 80)])),
    /between 1024 and 65535/,
  );
  await assert.rejects(
    () =>
      asOwner(() => setAppPorts("prj_1", [port(16379, 6379), port(16379, 1)])),
    /publishes 16379 twice/,
  );
});

test("a stack that became compose stops claiming its old ports", async () => {
  await seedApp(db, { id: "prj_1", teamId: TEAM_A });
  await seedApp(db, { id: "prj_2", teamId: TEAM_B, slug: "two" });
  await asOwner(() => setAppPorts("prj_1", [port(16379, 6379)]));
  await db.execute("update apps set source = 'compose' where id = 'prj_1'");

  await runWithIdentity({ userId: "user_2", teamId: TEAM_B }, () =>
    setAppPorts("prj_2", [port(16379, 6379)]),
  );
});

test("a compose stack publishes its ports in its own file", async () => {
  await seedApp(db, {
    id: "prj_1",
    teamId: TEAM_A,
    source: "compose",
    compose: "services:\n  web:\n    image: nginx\n",
  });
  await assert.rejects(
    () => asOwner(() => setAppPorts("prj_1", [port(16379, 6379)])),
    /own compose file/,
  );
});

test("a port another team's database already publishes is refused", async () => {
  await seedApp(db, { id: "prj_1", teamId: TEAM_A });
  await db.insert(databasesTable).values({
    id: "db_other",
    teamId: TEAM_B,
    name: "theirs",
    type: "postgres",
    version: "16",
    host: "db-theirs",
    port: 5432,
    username: "app",
    dbName: "app",
    connectionStringEnc: "v1..x.y.z",
    status: "running",
    serverId: SERVER_1,
    exposedPublicly: true,
    exposedPort: 25432,
    cronEnabled: false,
    sizeMb: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  await assert.rejects(
    () => asOwner(() => setAppPorts("prj_1", [port(25432, 5432)])),
    /already published on this server/,
  );
});

test("a port another APP publishes is refused, and its own is not", async () => {
  await seedApp(db, { id: "prj_1", teamId: TEAM_A });
  await seedApp(db, { id: "prj_2", teamId: TEAM_B, slug: "two" });
  await asOwner(() => setAppPorts("prj_1", [port(16379, 6379)]));
  await assert.rejects(
    () =>
      runWithIdentity({ userId: "user_2", teamId: TEAM_B }, () =>
        setAppPorts("prj_2", [port(16379, 6379)]),
      ),
    /already published on this server/,
  );
  await asOwner(() => setAppPorts("prj_1", [port(16379, 6380)]));
});

test("two teams saving the same port at once: one gets it, the other is refused", async () => {
  await seedApp(db, { id: "prj_1", teamId: TEAM_A });
  await seedApp(db, { id: "prj_2", teamId: TEAM_B, slug: "two" });
  const results = await Promise.allSettled([
    asOwner(() => setAppPorts("prj_1", [port(17000, 80)])),
    runWithIdentity({ userId: "user_2", teamId: TEAM_B }, () =>
      setAppPorts("prj_2", [port(17000, 80)]),
    ),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [
    "fulfilled",
    "rejected",
  ]);
});

test("an App moved while its ports are saved is checked on the server it is on", async () => {
  await seedServer(db, "srv_2");
  await seedApp(db, { id: "prj_1" });
  await seedApp(db, { id: "prj_2", slug: "two", serverId: "srv_2" });
  await asOwner(() => setAppPorts("prj_2", [port(16379, 6379)]));
  const moving = new Proxy(db, {
    get(target, key) {
      if (key !== "transaction") return Reflect.get(target, key);
      return async (run: Parameters<TestDb["transaction"]>[0]) => {
        await db
          .update(appsTable)
          .set({ serverId: "srv_2" })
          .where(eq(appsTable.id, "prj_1"));
        return db.transaction(run);
      };
    },
  });
  __setTestDb(moving);
  try {
    await assert.rejects(
      asOwner(() => setAppPorts("prj_1", [port(16379, 6379)])),
      /16379/,
    );
  } finally {
    __setTestDb(db);
  }
  assert.deepEqual((await loadAppGraph("prj_1"))!.ports ?? [], []);
});
