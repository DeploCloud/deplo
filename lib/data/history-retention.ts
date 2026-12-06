import "server-only";

import {
  and,
  eq,
  gt,
  inArray,
  lt,
  notExists,
  notInArray,
  or,
  sql,
} from "drizzle-orm";

import { getDb } from "../db/client";
import { activities } from "../db/schema/control-plane/activity";
import {
  appEnvironments,
  apps as appsTable,
} from "../db/schema/control-plane/apps";
import {
  appPreviews,
  deployments as deploymentsTable,
} from "../db/schema/control-plane/deployments";
import { MAX_ROLLBACK_KEEP } from "../types/app";
import { IN_PROGRESS } from "./deployments/cancel-and-delete";
import { historyRetention } from "./instance-settings/settings-store";

const BATCH = 500;
const DAY_MS = 24 * 60 * 60 * 1000;

// Never a deployment something still points at, one still running, or one a rollback could go back to.
async function oldDeploymentIds(keep: number): Promise<string[]> {
  const d = deploymentsTable;
  const db = getDb();
  const newestFirst = sql`order by ${d.createdAt} desc, ${d.seq} desc`;
  const rollbackable = sql`(${d.environment} = 'production' and ${d.status} = 'ready')`;
  const ranked = db
    .select({
      id: d.id,
      status: d.status,
      rollbackable: sql<boolean>`${rollbackable}`.as("rollbackable"),
      n: sql<number>`row_number() over (partition by ${d.appId} ${newestFirst})`.as(
        "n",
      ),
      r: sql<number>`row_number() over (partition by ${d.appId}, ${rollbackable} ${newestFirst})`.as(
        "r",
      ),
    })
    .from(d)
    .as("ranked");
  const rows = await db
    .select({ id: ranked.id })
    .from(ranked)
    .where(
      and(
        gt(ranked.n, keep),
        notInArray(ranked.status, IN_PROGRESS),
        or(eq(ranked.rollbackable, false), gt(ranked.r, MAX_ROLLBACK_KEEP + 1)),
        notExists(
          db
            .select({ one: sql`1` })
            .from(appsTable)
            .where(eq(appsTable.latestDeploymentId, ranked.id)),
        ),
        notExists(
          db
            .select({ one: sql`1` })
            .from(appEnvironments)
            .where(eq(appEnvironments.latestDeploymentId, ranked.id)),
        ),
        notExists(
          db
            .select({ one: sql`1` })
            .from(appPreviews)
            .where(eq(appPreviews.latestDeploymentId, ranked.id)),
        ),
        notExists(
          db
            .select({ one: sql`1` })
            .from(d)
            .where(
              and(eq(d.rollbackOf, ranked.id), inArray(d.status, IN_PROGRESS)),
            ),
        ),
      ),
    )
    .limit(BATCH);
  return rows.map((r) => r.id);
}

/** Drops the deployments past each App's newest `deploymentsKept`, and Activity past its age. */
export async function sweepOldHistory(now = new Date()): Promise<void> {
  const { deploymentsKept, activityKeepDays } = await historyRetention();
  for (;;) {
    const ids = await oldDeploymentIds(deploymentsKept);
    if (ids.length === 0) break;
    await getDb()
      .delete(deploymentsTable)
      .where(inArray(deploymentsTable.id, ids));
    if (ids.length < BATCH) break;
  }
  const cutoff = new Date(now.getTime() - activityKeepDays * DAY_MS);
  await getDb()
    .delete(activities)
    .where(lt(activities.createdAt, cutoff.toISOString()));
}
