import { before, after, beforeEach } from "node:test";
import type { PGlite } from "@electric-sql/pglite";
import { and, eq } from "drizzle-orm";
import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { appPreviews } from "../../db/schema/control-plane/deployments";
import { memberships } from "../../db/schema/control-plane/access-control";
import { activities } from "../../db/schema/control-plane/activity";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import { runWithIdentity } from "../../auth/request-context";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import {
  __resetQueueForTest,
  __setRunnerForTest,
} from "../../deploy/deploy-queue";
import { __resetLocalLeases } from "../../scheduler/lease";
import { nowIso } from "../../ids";
import { invalidateFrozen } from "../deplo-move/freeze";
import {
  seedIdentity,
  TEAM_A,
  TEAM_B,
  TRUNCATE_IDENTITY,
  USER_1,
} from "../identity-test-helpers";
import {
  seedApp,
  seedDeployment,
  seedPreview,
  seedServer,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";
import { seedRun, seedS3, TRUNCATE_BACKUPS } from "../backup-test-helpers";
import { __resetSuspendedPageForTest } from "./suspended-page";

export const STAFF = "user_staff";
export const ONLY_HERE = "user_only_here";
export const ALSO_B = "user_also_b";
export const DAY = 86_400_000;
export const later = (days: number) => new Date(Date.now() + days * DAY);
export const PROFILE = Symbol.for("deplo.instance-profile");
export const asOrigin = () => {
  (globalThis as Record<symbol, unknown>)[PROFILE] = "origin";
};

export let db: TestDb;
export let pg: PGlite;
export let deleted: string[] = [];

export const as = <T>(userId: string, fn: () => Promise<T>, teamId = TEAM_A) =>
  runWithIdentity({ userId, teamId }, fn);
export const staff = <T>(fn: () => Promise<T>) => as(STAFF, fn, TEAM_B);
// Payment links belong to a Deplo with Origin, which asks its staff for a second factor.
export const sellsPlans = async () => {
  asOrigin();
  await pg.exec(
    `update users set two_factor_enabled = true where id = '${STAFF}'`,
  );
};
export const refusal = (key: string) => (e: unknown) =>
  (e as { key?: string }).key === key;
export const status = async (id: string) =>
  (
    await db
      .select({ s: appsTable.status })
      .from(appsTable)
      .where(eq(appsTable.id, id))
  )[0]?.s;
export const appIds = async () =>
  (await db.select({ id: appsTable.id }).from(appsTable)).map((a) => a.id);
export const teamIds = async () =>
  (await db.select({ id: teamsTable.id }).from(teamsTable))
    .map((t) => t.id)
    .sort();
// Runs `meanwhile` just before the first transaction: past every read before it, ahead of the locked one.
export async function racing<T>(
  meanwhile: (db: TestDb) => Promise<unknown>,
  fn: () => Promise<T>,
): Promise<{ result: T; raced: boolean }> {
  let raced = false;
  __setTestDb(
    new Proxy(db, {
      get(target, key, receiver) {
        if (key !== "transaction") return Reflect.get(target, key, receiver);
        return async (...args: Parameters<TestDb["transaction"]>) => {
          if (!raced) {
            raced = true;
            await meanwhile(target);
          }
          return target.transaction(...args);
        };
      },
    }),
  );
  try {
    return { result: await fn(), raced };
  } finally {
    __setTestDb(db);
  }
}
export const instanceActivity = async () =>
  (
    await db
      .select({ key: activities.messageKey })
      .from(activities)
      .where(
        and(eq(activities.teamId, TEAM_A), eq(activities.type, "instance")),
      )
      .orderBy(activities.seq)
  ).map((r) => r.key);

/** What a test sets before it acts, and what the fakes saw. */
export const fake = {
  calls: [] as string[],

  offline: false,

  refuseDeletes: false,
};

/** Registers the database, the fakes and what each test starts from. */
export function appLifecycleFixture(): void {
  before(async () => {
    ({ db, pg } = await makeTestDb());
    __setTestDb(db);
    __setRunnerForTest(async () => {});
    // A server that answers everything, or none at all while `offline`.
    __setAgentConnectorForTest(async () => {
      if (fake.offline) throw new Error("the server is not answering");
      return new Proxy(
        {},
        {
          get(_t, prop: string) {
            if (prop === "close") return () => {};
            if (prop === "then") return undefined;
            return async (...args: unknown[]) => {
              if (prop === "stopStack" || prop === "startStack")
                fake.calls.push(`${prop} ${String(args[0])}`);
              if (prop === "s3Delete" || prop === "storeDelete") {
                const t = args[0] as { objectKey?: string; key?: string };
                if (fake.refuseDeletes)
                  return { ok: false, error: "AccessDenied", deleted: 0 };
                deleted.push(t.objectKey ?? t.key ?? "");
                return { ok: true, error: "", deleted: 1 };
              }
              if (prop === "hello")
                return { ok: true, capabilities: ["backup", "backup-store"] };
              if (prop === "listInstances") return [];
              if (prop === "readStack") return { exists: false, yaml: "" };
              return { ok: true, error: "" };
            };
          },
        },
      ) as unknown as AgentConnection;
    });
  });
  after(async () => {
    __resetSuspendedPageForTest();
    __resetQueueForTest();
    __setAgentConnectorForTest();
    __resetTestDb();
    await pg.close();
  });
  beforeEach(async () => {
    fake.calls = [];
    deleted = [];
    fake.offline = false;
    fake.refuseDeletes = false;
    delete (globalThis as Record<symbol, unknown>)[PROFILE];
    __resetSuspendedPageForTest();
    await pg.exec(`${TRUNCATE_BACKUPS}
    ${TRUNCATE_PROJECT_GRAPH}
    truncate table cron_jobs, deplo_moves, team_ceilings, suspension_running, activities, extension_user_grants restart identity cascade;
    ${TRUNCATE_IDENTITY}`);
    invalidateFrozen();
    __resetLocalLeases();
    await seedIdentity(db, {
      users: [
        { id: USER_1, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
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
    await seedApp(db, { id: "prj_web", slug: "web", status: "active" });
    await seedApp(db, { id: "prj_other", slug: "other", status: "active" });
    await seedPreview(db, { id: "pv_1", appId: "prj_web", prNumber: 1 });
    await seedDeployment(db, {
      id: "dep_pv",
      appId: "prj_web",
      environment: "preview",
      previewId: "pv_1",
      deployKey: "web__pr-1",
    });
    await db
      .update(appPreviews)
      .set({ latestDeploymentId: "dep_pv" })
      .where(eq(appPreviews.id, "pv_1"));
    await seedS3(db, { id: "s3_1" });
    await seedRun(db, {
      id: "r_web",
      destinationId: "s3_1",
      targetKind: "app",
      appId: "prj_web",
    });
  });
}
