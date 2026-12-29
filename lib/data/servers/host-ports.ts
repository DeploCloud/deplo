import "server-only";

import { and, eq, ne, sql } from "drizzle-orm";

import { getDb, type DbTx } from "../../db/client";
import {
  appPorts as appPortsTable,
  apps as appsTable,
} from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { addressesOfApp, heldOn } from "../ip-pool/binding";
import { isHostingProfile } from "../hosting/profile";

// A port on no address in particular is on every address, so it collides with all of them.
export async function hostPortClaimed(
  serverId: string,
  port: number,
  except?: { appId?: string; databaseId?: string },
  db: DbTx | ReturnType<typeof getDb> = getDb(),
  on: { address?: string | null; protocol?: "tcp" | "udp" } = {},
): Promise<boolean> {
  const held = await heldOn(serverId, db);
  const protocol = (await isHostingProfile(db)) ? on.protocol : undefined;
  const mine = on.address ?? null;
  const overlaps = (theirs: string | null) =>
    mine == null || theirs == null || theirs === mine;
  const dbs = await db
    .select({ id: databasesTable.id, teamId: databasesTable.teamId })
    .from(databasesTable)
    .where(
      and(
        eq(databasesTable.serverId, serverId),
        eq(databasesTable.exposedPublicly, true),
        eq(databasesTable.exposedPort, port),
      ),
    );
  if (
    protocol !== "udp" &&
    dbs.some(
      (r) =>
        r.id !== except?.databaseId &&
        overlaps(addressesOfApp(held, r)[0] ?? null),
    )
  )
    return true;
  const claimed = await db
    .select({
      id: appsTable.id,
      teamId: appsTable.teamId,
      protocol: appPortsTable.protocol,
    })
    .from(appPortsTable)
    .innerJoin(appsTable, eq(appsTable.id, appPortsTable.appId))
    .where(
      and(
        eq(appsTable.serverId, serverId),
        eq(appPortsTable.published, port),
        ne(appsTable.source, "compose"),
      ),
    );
  return claimed.some(
    (r) =>
      r.id !== except?.appId &&
      (protocol == null || r.protocol === protocol) &&
      overlaps(addressesOfApp(held, r)[0] ?? null),
  );
}

// Taken inside the writer's transaction, so two writers on one server cannot both pass the check.
export async function lockHostPorts(tx: DbTx, serverId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`host-ports:${serverId}`}))`,
  );
}
