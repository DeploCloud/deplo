import { eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { clusterDnsZones } from "../../db/schema/control-plane/clusters";
import { newId, nowIso } from "../../ids";

/** A cluster's DNS zone as Deplo would have made it; returns its id. */
export async function seedClusterZone(
  clusterId: string,
  name: string,
  providerId: string | null = null,
): Promise<string> {
  const id = newId("czone");
  await getDb()
    .insert(clusterDnsZones)
    .values({ id, clusterId, name, providerId, createdAt: nowIso() });
  return id;
}

/** The zone gone, as when its cluster is: its servers are told to stop on the next pass. */
export async function dropClusterZone(id: string): Promise<void> {
  await getDb().delete(clusterDnsZones).where(eq(clusterDnsZones.id, id));
}
