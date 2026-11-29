import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import {
  isLoopbackIp,
  isWildcardIp,
  rehostWildcard,
  wildcardEmbeddedIp,
} from "../../deploy/domains";
import { parseHostAddress } from "../../host-address";
import { recordActivity } from "../activity";
import { syncProductionUrl } from "../domains/primary-domain";
import { repointRedirects } from "../domains/www-pairing";
import { getServerById, requireAdminServer } from "./roster";
import { serverAddressChoices, serverWildcardIp } from "./addresses";
import type { AddressFamily, Server } from "../../types/server";

export const ADDRESS_FAMILIES: readonly AddressFamily[] = ["ipv4", "ipv6"];

const LABEL: Record<AddressFamily, string> = { ipv4: "IPv4", ipv6: "IPv6" };

// Every generated name an app on this server holds moves with the address, or it would answer from the old one.
export async function rehostServerDomains(
  serverId: string,
  fromIp: string,
  toIp: string,
): Promise<number> {
  const rows = await getDb()
    .select({
      id: domainsTable.id,
      name: domainsTable.name,
      appId: domainsTable.appId,
      teamId: appsTable.teamId,
    })
    .from(domainsTable)
    .innerJoin(appsTable, eq(appsTable.id, domainsTable.appId))
    .where(
      and(eq(appsTable.serverId, serverId), eq(domainsTable.source, "auto")),
    );
  const moved = new Map<string, string>();
  for (const row of rows) {
    if (wildcardEmbeddedIp(row.name) !== fromIp) continue;
    const name = rehostWildcard(row.name, toIp);
    if (name === row.name) continue;
    await getDb()
      .update(domainsTable)
      .set({ name })
      .where(eq(domainsTable.id, row.id));
    await repointRedirects(row.appId, row.name, name, row.teamId);
    moved.set(row.appId, row.teamId);
  }
  for (const appId of moved.keys()) await syncProductionUrl(appId);
  return moved.size;
}

/** Generated domains on the server's IPv4 or IPv6, read automatically; clears a typed address. */
export async function setServerAddressFamily(
  id: string,
  family: AddressFamily | null,
): Promise<{ server: Server; appsMoved: number }> {
  const { teamId, user, server } = await requireAdminServer(id);
  if (family !== null && !ADDRESS_FAMILIES.includes(family))
    throw new Error(`Unknown address kind "${family}". Pick "ipv4" or "ipv6".`);
  if (family === server.generatedAddressFamily && !server.preferredAddress)
    return { server, appsMoved: 0 };

  const next = {
    ...server,
    generatedAddressFamily: family,
    preferredAddress: null,
  };
  if (family) {
    const choices = await serverAddressChoices(next);
    if (!choices[family])
      throw new Error(
        `${server.name} has no ${LABEL[family]} address Deplo can use, so its generated domains cannot move there.`,
      );
  }
  const appsMoved = await moveTo(server, next, {
    generatedAddressFamily: family,
    preferredAddress: null,
  });
  await recordActivity(
    "server",
    family
      ? `Set the generated domains on ${server.name} to its ${LABEL[family]}`
      : `Left ${server.name} to pick the address of its generated domains automatically`,
    user.name,
    null,
    teamId,
  );
  return { server: (await getServerById(id))!, appsMoved };
}

/** Generated domains on an IPv4 or IPv6 an admin typed; null goes back to the automatic one. */
export async function setServerPreferredAddress(
  id: string,
  address: string | null,
): Promise<{ server: Server; appsMoved: number }> {
  const { teamId, user, server } = await requireAdminServer(id);
  const typed = address?.trim() ? parseHostAddress(address) : null;
  if (address?.trim() && (!typed || typed.kind === "hostname"))
    throw new Error(MANUAL_ADDRESS_ERROR);
  const chosen = typed?.host ?? null;
  if (chosen && (!isWildcardIp(chosen) || isLoopbackIp(chosen)))
    throw new Error(MANUAL_ADDRESS_ERROR);
  if (chosen === server.preferredAddress) return { server, appsMoved: 0 };

  const next = { ...server, preferredAddress: chosen };
  const appsMoved = await moveTo(server, next, { preferredAddress: chosen });
  await recordActivity(
    "server",
    chosen
      ? `Set the generated domains on ${server.name} to ${chosen}`
      : `Left ${server.name} to pick the address of its generated domains automatically`,
    user.name,
    null,
    teamId,
  );
  return { server: (await getServerById(id))!, appsMoved };
}

const MANUAL_ADDRESS_ERROR =
  "Enter an IPv4 address like 203.0.113.7 or a public IPv6 address like 2001:db8::1.";

async function moveTo(
  server: Server,
  next: Server,
  set: Partial<Pick<Server, "generatedAddressFamily" | "preferredAddress">>,
): Promise<number> {
  const [fromIp, toIp] = await Promise.all([
    serverWildcardIp(server),
    serverWildcardIp(next),
  ]);
  await getDb()
    .update(serversTable)
    .set(set)
    .where(eq(serversTable.id, server.id));
  return fromIp && toIp && fromIp !== toIp
    ? rehostServerDomains(server.id, fromIp, toIp)
    : 0;
}
