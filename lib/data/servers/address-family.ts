import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import {
  isDeploHostServer,
  isLoopbackIp,
  isWildcardIp,
  rehostWildcard,
  wildcardEmbeddedIp,
} from "../../deploy/domains";
import { canonicalHost, parseHostAddress } from "../../host-address";
import { recordActivity } from "../activity";
import { instanceFrozen } from "../deplo-move/freeze";
import { followServerRecords } from "../dns-providers/follow";
import { syncProductionUrl } from "../domains/primary-domain";
import { repointRedirects } from "../domains/www-pairing";
import { everGivenOn } from "../ip-pool/binding";
import { withKeyedLock } from "../keyed-mutex";
import { getServerById, requireAdminServer } from "./roster";
import {
  replacementFor,
  serverAddressChoices,
  serverWildcardIp,
} from "./addresses";
import type { AddressFamily, Server } from "../../types/server";
import { userError } from "../../i18n/user-error";
import { activityText } from "../../i18n/activity-text";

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

/** Its agent no longer has the address Deplo kept: the server, its generated names, their routes and its DNS records go to the one it has. */
export async function followServerAddress(
  serverId: string,
  reported: readonly string[],
): Promise<void> {
  await withKeyedLock(`server-address:${serverId}`, async () => {
    if (await instanceFrozen()) return;
    const server = await getServerById(serverId);
    if (!server || server.importOnly || isDeploHostServer(server)) return;
    // A team's address is on the server too, and is never the server's own.
    const given = await everGivenOn(serverId);
    const own = reported.filter((a) => !given.includes(a));
    const now = (stored: string) =>
      (replacementFor(stored, reported) && replacementFor(stored, own)) ??
      stored;
    const ip = now(server.ip);
    const host = now(server.host);
    if (ip === server.ip && host === server.host) return;
    const was = canonicalHost(server.ip);
    // Names first: cut short here, the next link starts again from the address still stored.
    if (ip !== server.ip && server.preferredAddress !== was)
      await rehostServerDomains(serverId, was, ip);
    await getDb()
      .update(serversTable)
      .set({ ip, host })
      .where(eq(serversTable.id, serverId));
    await recordActivity(
      "server",
      activityText("servers.addressChanged", {
        server: server.name,
        address: ip === server.ip ? host : ip,
      }),
      "Deplo",
    );
    await rerouteNamesOn(serverId, ip);
    await followServerRecords(serverId, { left: was });
  });
}

async function rerouteNamesOn(serverId: string, ip: string): Promise<void> {
  const rows = await getDb()
    .select({ appId: domainsTable.appId, name: domainsTable.name })
    .from(domainsTable)
    .innerJoin(appsTable, eq(appsTable.id, domainsTable.appId))
    .where(
      and(eq(appsTable.serverId, serverId), eq(domainsTable.source, "auto")),
    );
  const { rerouteApp } = await import("../../deploy/build/reroute");
  const named = rows.filter((r) => wildcardEmbeddedIp(r.name) === ip);
  for (const appId of new Set(named.map((r) => r.appId)))
    // The rename is saved: a reroute that fails here lands with the App's next deploy.
    await rerouteApp(appId).catch((e) =>
      console.warn(`[deplo] reroute after an address change failed:`, e),
    );
}

/** Generated domains on the server's IPv4 or IPv6, read automatically; clears a typed address. */
export async function setServerAddressFamily(
  id: string,
  family: AddressFamily | null,
): Promise<{ server: Server; appsMoved: number }> {
  const { teamId, user, server } = await requireAdminServer(id);
  if (family !== null && !ADDRESS_FAMILIES.includes(family))
    throw userError("servers.address.familyUnknown", { family });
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
      throw userError("servers.address.familyMissing", {
        server: server.name,
        family: LABEL[family],
      });
  }
  const appsMoved = await moveTo(server, next, {
    generatedAddressFamily: family,
    preferredAddress: null,
  });
  await recordActivity(
    "server",
    family
      ? activityText("servers.domainsFamily", {
          server: server.name,
          family: LABEL[family],
        })
      : activityText("servers.domainsAuto", { server: server.name }),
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
    throw userError("servers.address.manualInvalid");
  const chosen = typed?.host ?? null;
  if (chosen && (!isWildcardIp(chosen) || isLoopbackIp(chosen)))
    throw userError("servers.address.manualInvalid");
  if (chosen === server.preferredAddress) return { server, appsMoved: 0 };

  const next = { ...server, preferredAddress: chosen };
  const appsMoved = await moveTo(server, next, { preferredAddress: chosen });
  await recordActivity(
    "server",
    chosen
      ? activityText("servers.domainsAddress", {
          server: server.name,
          address: chosen,
        })
      : activityText("servers.domainsAuto", { server: server.name }),
    user.name,
    null,
    teamId,
  );
  return { server: (await getServerById(id))!, appsMoved };
}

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
