import { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { suspensionRunning } from "../../db/schema/control-plane/identity";
import { runWithIdentity } from "../../auth/request-context";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { __resetLocalLeases } from "../../scheduler/lease";
import {
  seedApp,
  seedServer,
  SERVER_1,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";
import { seedDatabase } from "../backup-test-helpers";
import {
  seedIdentity,
  TEAM_A,
  TEAM_B,
  TRUNCATE_IDENTITY,
  USER_1,
} from "../identity-test-helpers";

export const STAFF = "user_staff";
const STACK = "services:\n  api:\n    image: nginx\n    restart: always\n";
const LOCKS = Symbol.for("deplo.data.keyed-mutex");

export let db: TestDb;
export let pg: PGlite;
export let calls: string[] = [];
/** Which stacks run on the server, by their key. */
export let up = new Set<string>();
/** What its server does not start. */
export let broken = new Set<string>();
export const server: { offline: boolean; dies?: string; died?: () => void } = {
  offline: false,
};

/** web and db-one run, idle and broken do not, failed runs though Deplo has it in error. */
export function suspensionFixture(): void {
  before(async () => {
    ({ db, pg } = await makeTestDb());
    __setTestDb(db);
    __setAgentConnectorForTest(async () => {
      if (server.offline) throw new Error("the server is not answering");
      const act = (what: string, runs: boolean) => async (slug: string) => {
        if (server.dies === `${what} ${slug}`) {
          server.died?.();
          await new Promise(() => {});
        }
        calls.push(`${what} ${slug}`);
        if (runs && broken.has(slug)) return { ok: false, error: "no image" };
        if (runs) up.add(slug);
        else up.delete(slug);
        return { ok: true, error: "" };
      };
      return {
        hello: async () => ({ capabilities: [] }),
        stopStack: act("stop", false),
        startStack: act("start", true),
        reroute: async (r: { slug: string }) => act("reroute", true)(r.slug),
        readStack: async () => ({ exists: true, yaml: "services: {}\n" }),
        listInstances: async (_id: string, slug: string) => [
          { name: slug, running: up.has(slug) },
        ],
        close() {},
      } as unknown as AgentConnection;
    });
  });
  after(async () => {
    __setAgentConnectorForTest();
    __resetTestDb();
    await pg.close();
  });
  beforeEach(async () => {
    Object.assign(server, { offline: false, dies: undefined });
    __resetLocalLeases();
    await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
      truncate table databases, suspension_running, activities restart identity cascade;
      ${TRUNCATE_IDENTITY}`);
    await seedIdentity(db, {
      users: [
        { id: USER_1, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
        { id: STAFF, teamId: TEAM_B, role: "owner", isInstanceAdmin: true },
      ],
    });
    await seedServer(db, SERVER_1, { provisioned: true });
    for (const [slug, status] of [
      ["web", "active"],
      ["idle", "idle"],
      ["failed", "error"],
      ["broken", "error"],
    ] as const)
      await seedApp(db, {
        id: `prj_${slug}`,
        slug,
        status,
        source: "compose",
        compose: STACK,
      });
    await seedDatabase(db, { id: "db_1", name: "one", serverId: SERVER_1 });
    await seedDatabase(db, { id: "db_2", name: "two", serverId: SERVER_1 });
    await db
      .update(databasesTable)
      .set({ status: "error" })
      .where(eq(databasesTable.id, "db_2"));
    up = new Set(["web", "failed", "db-one"]);
    broken = new Set();
    calls = [];
  });
}

export const forgetCalls = () => void (calls = []);
export const staff = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: STAFF, teamId: TEAM_B }, fn);
export const asOwner = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);
export const running = () => [...up].toSorted();
export const statusOf = async (id: string) =>
  (await db.select().from(appsTable).where(eq(appsTable.id, id)))[0]!.status;
export const remembered = async () =>
  (await db.select().from(suspensionRunning)).map((r) => r.id).toSorted();
export const dockerRestarts = (...slugs: string[]) => {
  for (const s of slugs) up.add(s);
  calls = [];
};

/** The panel goes away while its server is doing `at`, and comes back holding no lock. */
export async function diesAt(
  at: string,
  run: () => Promise<unknown>,
): Promise<void> {
  const reached = new Promise<string>((r) => {
    server.died = () => r("died");
  });
  server.dies = at;
  void run().catch(() => {});
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<string>((r) => {
    timer = setTimeout(() => r("never got there"), 5000);
  });
  assert.equal(await Promise.race([reached, late]), "died");
  clearTimeout(timer);
  server.dies = undefined;
  (globalThis as unknown as Record<symbol, Map<string, unknown>>)[
    LOCKS
  ]!.clear();
  calls = [];
}
