import "server-only";

import { and, lt, ne, sql } from "drizzle-orm";

import { getDb } from "../../db/client";
import { migrationRuns as runsTable } from "../../db/schema/control-plane/migration";

export const MIGRATION_HISTORY_DAYS = 90;

/** Deletes every finished migration older than the history window, with its report and log. */
export async function sweepOldMigrationRuns(now = new Date()): Promise<void> {
  const cutoff = new Date(
    now.getTime() - MIGRATION_HISTORY_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
  await getDb()
    .delete(runsTable)
    .where(
      and(
        ne(runsTable.status, "running"),
        lt(
          sql`coalesce(${runsTable.finishedAt}, ${runsTable.startedAt})`,
          cutoff,
        ),
      ),
    );
}
