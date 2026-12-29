import "server-only";

import { and, eq, isNotNull, isNull, ne, or } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import { ipAssignments } from "../../db/schema/control-plane/network";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import { finishRelease, releaseAddressAs } from "./release";

/** Frees the addresses whose team is gone, or whose App is gone or in another team. One that cannot go yet is tried again by the maintenance sweep. */
export async function releaseOrphanAddresses(): Promise<void> {
  const rows = await getDb()
    .select({ id: ipAssignments.id, address: ipAssignments.address })
    .from(ipAssignments)
    .leftJoin(teamsTable, eq(teamsTable.id, ipAssignments.teamId))
    .leftJoin(appsTable, eq(appsTable.id, ipAssignments.appId))
    .where(
      and(
        isNull(ipAssignments.releasedAt),
        or(
          isNull(teamsTable.id),
          and(
            isNotNull(ipAssignments.appId),
            or(
              isNull(appsTable.id),
              ne(appsTable.teamId, ipAssignments.teamId),
            ),
          ),
        ),
      ),
    );
  for (const { id, address } of rows)
    await releaseAddressAs(id, { actor: "Deplo" }).catch((e) =>
      console.warn(`[deplo] ${address} is not freed yet:`, e),
    );
}

/** The maintenance sweep: goes on with the releases a restart cut short, on the servers Deplo still has. */
export async function finishOpenReleases(): Promise<void> {
  const rows = await getDb()
    .select({ id: ipAssignments.id, address: ipAssignments.address })
    .from(ipAssignments)
    .innerJoin(serversTable, eq(serversTable.id, ipAssignments.serverId))
    .where(eq(ipAssignments.releaseOpen, true));
  for (const { id, address } of rows)
    await finishRelease(id).catch((e) =>
      console.warn(`[deplo] the release of ${address} is not over yet:`, e),
    );
}
