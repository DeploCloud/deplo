import "server-only";

import { and, eq, inArray, isNotNull } from "drizzle-orm";

import { getDb, type DbTx } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import {
  ipAssignments,
  ipPortsLeft,
} from "../../db/schema/control-plane/network";

export interface StackOn {
  id: string;
  slug: string;
  serverId: string;
}

/** Where else the stacks of these Apps may still be: the server one is leaving, and any whose address waits on it because a move could not remove it there. */
export async function leftStacksOf(
  apps: StackOn[],
  db: DbTx | ReturnType<typeof getDb> = getDb(),
): Promise<StackOn[]> {
  const ids = apps.map((a) => a.id);
  const [leaving, waited] = await Promise.all([
    db
      .select({ id: appsTable.id, serverId: appsTable.migrateFromServerId })
      .from(appsTable)
      .where(
        and(
          inArray(appsTable.id, ids),
          isNotNull(appsTable.migrateFromServerId),
        ),
      ),
    db
      .selectDistinct({
        id: ipPortsLeft.workloadId,
        serverId: ipAssignments.serverId,
      })
      .from(ipPortsLeft)
      .innerJoin(ipAssignments, eq(ipAssignments.id, ipPortsLeft.assignmentId))
      .where(
        and(eq(ipPortsLeft.kind, "app"), inArray(ipPortsLeft.workloadId, ids)),
      ),
  ]);
  return apps.flatMap(({ id, slug, serverId }) =>
    [
      ...new Set(
        [...leaving, ...waited]
          .filter((r) => r.id === id && r.serverId !== serverId)
          .map((r) => r.serverId!),
      ),
    ].map((other) => ({ id, slug, serverId: other })),
  );
}
