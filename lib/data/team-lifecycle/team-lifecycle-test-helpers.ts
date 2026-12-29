import { before, after, beforeEach } from "node:test";
import type { PGlite } from "@electric-sql/pglite";
import { and, eq } from "drizzle-orm";
import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { memberships } from "../../db/schema/control-plane/access-control";
import { activities } from "../../db/schema/control-plane/activity";
import { runWithIdentity } from "../../auth/request-context";
import { invalidateFrozen } from "../deplo-move/freeze";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import {
  __resetQueueForTest,
  __setRunnerForTest,
} from "../../deploy/deploy-queue";
import { nowIso } from "../../ids";
import {
  seedIdentity,
  TEAM_A,
  TEAM_B,
  TRUNCATE_IDENTITY,
  USER_1,
} from "../identity-test-helpers";
import {
  seedApp,
  seedServer,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";
import { seedDatabase, TRUNCATE_BACKUPS } from "../backup-test-helpers";

export const STAFF = "user_staff";
export const MEMBER = "user_member";
export const ONLY_HERE = "user_only_here";
export const ALSO_B = "user_also_b";
export const PROFILE = Symbol.for("deplo.instance-profile");
export const asHosting = () => {
  (globalThis as Record<symbol, unknown>)[PROFILE] = "hosting";
};

export let db: TestDb;
export let pg: PGlite;

export const as = <T>(userId: string, fn: () => Promise<T>, teamId = TEAM_A) =>
  runWithIdentity({ userId, teamId }, fn);
export const staff = <T>(fn: () => Promise<T>) => as(STAFF, fn, TEAM_B);
export const refusal = (key: string) => (e: unknown) =>
  (e as { key?: string }).key === key;
export const instanceActivity = async (teamId: string) =>
  (
    await db
      .select({ key: activities.messageKey })
      .from(activities)
      .where(
        and(eq(activities.teamId, teamId), eq(activities.type, "instance")),
      )
  ).map((r) => r.key);

/** What a test sets before it acts, and what the fakes saw. */
export const fake = {
  calls: [] as string[],
};

/** Registers the database, the fakes and what each test starts from. */
export function teamLifecycleFixture(): void {
  before(async () => {
    ({ db, pg } = await makeTestDb());
    __setTestDb(db);
    __setRunnerForTest(async () => {});
    __setAgentConnectorForTest(
      async () =>
        ({
          stopStack: async (key: string) => {
            fake.calls.push(`stop ${key}`);
            return { ok: true, error: "" };
          },
          startStack: async (key: string) => {
            fake.calls.push(`start ${key}`);
            return { ok: true, error: "" };
          },
          readStack: async () => ({ exists: false, yaml: "" }),
          destroyStack: async () => ({ ok: true, error: "" }),
          listInstances: async () => [],
          reroute: async (r: { name?: string; project?: string }) => {
            fake.calls.push(`reroute ${r.name ?? r.project ?? ""}`);
            return { ok: true, error: "" };
          },
          close() {},
        }) as unknown as AgentConnection,
    );
  });
  after(async () => {
    __resetQueueForTest();
    __setAgentConnectorForTest();
    __resetTestDb();
    await pg.close();
  });
  beforeEach(async () => {
    fake.calls = [];
    delete (globalThis as Record<symbol, unknown>)[PROFILE];
    await pg.exec(`${TRUNCATE_BACKUPS}
    ${TRUNCATE_PROJECT_GRAPH}
    truncate table cron_jobs, deplo_moves, team_ceilings, suspension_running, activities restart identity cascade;
    ${TRUNCATE_IDENTITY}`);
    invalidateFrozen();
    await seedIdentity(db, {
      users: [
        { id: USER_1, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
        { id: MEMBER, teamId: TEAM_A, role: "member" },
        { id: ONLY_HERE, teamId: TEAM_A, role: "member" },
        { id: ALSO_B, teamId: TEAM_B, role: "owner", isInstanceAdmin: false },
        { id: STAFF, teamId: TEAM_B, role: "member", isInstanceAdmin: true },
      ],
    });
    await db.insert(memberships).values({
      id: "mem_also_b_in_a",
      userId: ALSO_B,
      teamId: TEAM_A,
      role: "member",
      createdAt: nowIso(),
    });
    await seedServer(db);
    await seedApp(db, { id: "prj_live", slug: "live", status: "active" });
    await seedApp(db, { id: "prj_idle", slug: "idle", status: "idle" });
    await seedDatabase(db, { id: "db_live", name: "pg", status: "running" });
  });
}
