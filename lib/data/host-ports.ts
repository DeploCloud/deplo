import "server-only";

import { and, eq, ne, sql } from "drizzle-orm";

import { getDb, type DbTx } from "../db/client";
import {
  appPorts as appPortsTable,
  apps as appsTable,
} from "../db/schema/control-plane/apps";
import { databases as databasesTable } from "../db/schema/control-plane/databases";

export async function hostPortClaimed(
  serverId: string,
  port: number,
  except?: { appId?: string; databaseId?: string },
  db: DbTx | ReturnType<typeof getDb> = getDb(),
): Promise<boolean> {
  const dbs = await db
    .select({ id: databasesTable.id })
    .from(databasesTable)
    .where(
      and(
        eq(databasesTable.serverId, serverId),
        eq(databasesTable.exposedPublicly, true),
        eq(databasesTable.exposedPort, port),
      ),
    );
  if (dbs.some((r) => r.id !== except?.databaseId)) return true;
  const claimed = await db
    .select({ id: appsTable.id })
    .from(appPortsTable)
    .innerJoin(appsTable, eq(appsTable.id, appPortsTable.appId))
    .where(
      and(
        eq(appsTable.serverId, serverId),
        eq(appPortsTable.published, port),
        ne(appsTable.source, "compose"),
      ),
    );
  return claimed.some((r) => r.id !== except?.appId);
}

// Taken inside the writer's transaction, so two writers on one server cannot both pass the check.
export async function lockHostPorts(tx: DbTx, serverId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`host-ports:${serverId}`}))`,
  );
}
