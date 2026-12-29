import "server-only";

import { asc, eq, isNotNull, sql } from "drizzle-orm";

import { getDb } from "../../db/client";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import { requireInstanceAdmin } from "../../membership";
import { mergeOrder } from "../custom-order";

/** One order for every admin: the ids given lead, the rest keep theirs after them. */
export async function reorderServers(orderedIds: string[]): Promise<void> {
  await requireInstanceAdmin();
  await getDb().transaction(async (tx) => {
    const all = await tx
      .select({ id: serversTable.id })
      .from(serversTable)
      .orderBy(
        sql`${serversTable.position} asc nulls last`,
        asc(serversTable.createdAt),
        asc(serversTable.id),
      );
    const next = mergeOrder(
      orderedIds,
      all.map((r) => r.id),
    );
    for (const [position, id] of next.entries())
      await tx
        .update(serversTable)
        .set({ position })
        .where(eq(serversTable.id, id));
  });
}

/** Where each placed server sits; one never placed is absent. */
export async function displayPositions(): Promise<{
  servers: Map<string, number>;
}> {
  await requireInstanceAdmin();
  const servers = await getDb()
    .select({ id: serversTable.id, position: serversTable.position })
    .from(serversTable)
    .where(isNotNull(serversTable.position));
  return { servers: new Map(servers.map((r) => [r.id, r.position!])) };
}
