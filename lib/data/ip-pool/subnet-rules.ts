import "server-only";

import { and, asc, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import {
  serverIpAddresses,
  serverIpSubnets,
  type SubnetUse,
} from "../../db/schema/control-plane/network";
import { isInside, parseSubnet, type Subnet } from "../../infra/ip-subnet";

export interface PlacedSubnet extends Subnet {
  serverId: string;
  use: SubnetUse;
  teamId: string | null;
  createdAt: string;
}

export async function subnetsOn(serverId?: string): Promise<PlacedSubnet[]> {
  const rows = await getDb()
    .select()
    .from(serverIpSubnets)
    .where(serverId ? eq(serverIpSubnets.serverId, serverId) : undefined)
    .orderBy(asc(serverIpSubnets.createdAt), asc(serverIpSubnets.cidr));
  return rows.map(({ serverId, use, teamId, createdAt, cidr }) => ({
    ...parseSubnet(cidr)!,
    serverId,
    use,
    teamId,
    createdAt,
  }));
}

/** Whether that team may have the address as its own: what staff said of it, else what they said of its subnet. */
export async function mayGive(
  serverId: string,
  address: string,
  teamId: string,
): Promise<boolean> {
  const [row] = await getDb()
    .select({ kind: serverIpAddresses.kind })
    .from(serverIpAddresses)
    .where(
      and(
        eq(serverIpAddresses.serverId, serverId),
        eq(serverIpAddresses.address, address),
      ),
    );
  if (row) return row.kind === "dedicated";
  const subnet = (await subnetsOn(serverId)).find((s) => isInside(s, address));
  if (!subnet || subnet.use === "shared") return false;
  return subnet.use === "dedicated" || subnet.teamId === teamId;
}
