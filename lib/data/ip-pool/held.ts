import "server-only";

import { and, eq, isNull } from "drizzle-orm";

import { getDb } from "../../db/client";
import {
  ipAssignments,
  serverIpAddresses,
  serverIpSubnets,
} from "../../db/schema/control-plane/network";

/** Whether a team holds an address or a subnet of its own. */
export async function holdsAddresses(teamId: string): Promise<boolean> {
  const db = getDb();
  const [held, subnets] = await Promise.all([
    db.$count(
      ipAssignments,
      and(eq(ipAssignments.teamId, teamId), isNull(ipAssignments.releasedAt)),
    ),
    db.$count(serverIpSubnets, eq(serverIpSubnets.teamId, teamId)),
  ]);
  return held + subnets > 0;
}

/** Whether a server has addresses set apart or given to a team: without them a standard Deplo has no Network tab. */
export async function hasOwnAddresses(serverId: string): Promise<boolean> {
  const db = getDb();
  const counts = await Promise.all([
    db.$count(
      ipAssignments,
      and(
        eq(ipAssignments.serverId, serverId),
        isNull(ipAssignments.releasedAt),
      ),
    ),
    db.$count(serverIpSubnets, eq(serverIpSubnets.serverId, serverId)),
    db.$count(
      serverIpAddresses,
      and(
        eq(serverIpAddresses.serverId, serverId),
        eq(serverIpAddresses.kind, "dedicated"),
      ),
    ),
  ]);
  return counts.some((n) => n > 0);
}
