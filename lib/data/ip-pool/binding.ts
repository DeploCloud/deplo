import "server-only";

import { and, asc, eq, isNull } from "drizzle-orm";

import { getDb, type DbTx } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { appPreviews as appPreviewsTable } from "../../db/schema/control-plane/deployments";
import {
  ipAssignments,
  serverIpAddresses,
} from "../../db/schema/control-plane/network";
import { teamServerUsage } from "../../db/schema/control-plane/quotas";
import { appNetwork, previewNetwork } from "../../deploy/network";
import type { PortBinding } from "../../deploy/compose-stack/port-binding";
import { parseHostAddress } from "../../host-address";
import { isLoopbackIp, isWildcardIp } from "../../deploy/domains";
import { isHostingProfile } from "../hosting/profile";
import { serverWildcardIp, type AddressedServer } from "../servers/addresses";

// DEP-282: which addresses an App publishes on and leaves from. Read at every render, never stored per port.

export type PoolKind = "shared" | "dedicated" | "egress";
export const POOL_KINDS: readonly PoolKind[] = [
  "shared",
  "dedicated",
  "egress",
];

export interface HeldAddress {
  id: string;
  address: string;
  teamId: string;
  appId: string | null;
}

export interface BindingApp {
  id: string;
  teamId: string;
  serverId: string;
}

export async function heldOn(
  serverId: string,
  db: DbTx | ReturnType<typeof getDb> = getDb(),
): Promise<HeldAddress[]> {
  return db
    .select({
      id: ipAssignments.id,
      address: ipAssignments.address,
      teamId: ipAssignments.teamId,
      appId: ipAssignments.appId,
    })
    .from(ipAssignments)
    .where(
      and(
        eq(ipAssignments.serverId, serverId),
        isNull(ipAssignments.releasedAt),
      ),
    )
    .orderBy(asc(ipAssignments.assignedAt), asc(ipAssignments.id));
}

/** The App's own addresses on its server, else its team's; the first is where its ports go. */
export function addressesOfApp(
  held: HeldAddress[],
  app: Pick<BindingApp, "id" | "teamId">,
): string[] {
  const own = held.filter((h) => h.appId === app.id).map((h) => h.address);
  if (own.length) return own;
  return held
    .filter((h) => h.teamId === app.teamId && h.appId == null)
    .map((h) => h.address);
}

export async function appAddresses(app: BindingApp): Promise<string[]> {
  return addressesOfApp(await heldOn(app.serverId), app);
}

/** The address an App's generated names carry: its own or its team's on that server, else the server's. */
export async function wildcardIpFor(
  server: AddressedServer,
  app: { id?: string; teamId: string },
  held?: HeldAddress[],
): Promise<string | null> {
  const base = await serverWildcardIp(server);
  const own = addressesOfApp(held ?? (await heldOn(server.id)), {
    id: app.id ?? "",
    teamId: app.teamId,
  }).filter((a) => isWildcardIp(a) && !isLoopbackIp(a));
  const family = base ? familyOf(base) : null;
  return own.find((a) => familyOf(a) === family) ?? own[0] ?? base;
}

/** Every address the team holds now, on any server. */
export async function teamAddresses(teamId: string): Promise<string[]> {
  return (
    await getDb()
      .select({ address: ipAssignments.address })
      .from(ipAssignments)
      .where(
        and(eq(ipAssignments.teamId, teamId), isNull(ipAssignments.releasedAt)),
      )
      .orderBy(asc(ipAssignments.assignedAt))
  ).map((r) => r.address);
}

export interface Egress {
  ipv4: string;
  ipv6: string;
}

const familyOf = (a: string) => parseHostAddress(a)?.kind;

export async function serverEgressAddresses(
  serverId: string,
): Promise<string[]> {
  return (
    await getDb()
      .select({ address: serverIpAddresses.address })
      .from(serverIpAddresses)
      .where(
        and(
          eq(serverIpAddresses.serverId, serverId),
          eq(serverIpAddresses.kind, "egress"),
        ),
      )
      .orderBy(asc(serverIpAddresses.createdAt))
  ).map((r) => r.address);
}

/** The first of each kind among `mine`, else among the server's egress addresses, else the host's own (empty). */
export function pickEgress(mine: string[], shared: string[]): Egress {
  const pick = (family: "ipv4" | "ipv6") =>
    mine.find((a) => familyOf(a) === family) ??
    shared.find((a) => familyOf(a) === family) ??
    "";
  return { ipv4: pick("ipv4"), ipv6: pick("ipv6") };
}

/** Whether staff gave this server a pool at all: without one everything stays as before. */
export async function serverHasPool(serverId: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ address: serverIpAddresses.address })
    .from(serverIpAddresses)
    .where(eq(serverIpAddresses.serverId, serverId))
    .limit(1);
  return Boolean(row);
}

/** An address as a compose short port syntax takes it: IPv6 in brackets. */
export function portHost(address: string): string {
  return familyOf(address) === "ipv6" ? `[${address}]` : address;
}

/** What a compose stack's ports bind to; undefined outside hosting for a team without an address there. */
export async function portBindingFor(
  app: BindingApp,
): Promise<PortBinding | undefined> {
  const held = await heldOn(app.serverId);
  const owned = held
    .filter((h) => h.teamId === app.teamId && (h.appId ?? app.id) === app.id)
    .map((h) => h.address);
  const required = await isHostingProfile();
  if (!required && owned.length === 0) return undefined;
  return { address: addressesOfApp(held, app)[0] ?? null, owned, required };
}

type NetworkWorkload = { teamId: string; environmentId: string | null };

async function workloadsOn(teamId: string, serverId: string) {
  const db = getDb();
  const cols = (t: typeof appsTable | typeof databasesTable) => ({
    teamId: t.teamId,
    environmentId: t.environmentId,
  });
  const [apps, dbs] = await Promise.all([
    db
      .select(cols(appsTable))
      .from(appsTable)
      .where(
        and(eq(appsTable.teamId, teamId), eq(appsTable.serverId, serverId)),
      ),
    db
      .select(cols(databasesTable))
      .from(databasesTable)
      .where(
        and(
          eq(databasesTable.teamId, teamId),
          eq(databasesTable.serverId, serverId),
        ),
      ),
  ]);
  return { apps, dbs };
}

/** Every network of the team on that server: its Environments', its top level's, its previews'. */
export async function teamNetworksOn(
  teamId: string,
  serverId: string,
  workloads?: { apps: NetworkWorkload[]; dbs: NetworkWorkload[] },
): Promise<string[]> {
  const { apps, dbs } = workloads ?? (await workloadsOn(teamId, serverId));
  const previews = await getDb()
    .select({ deployKey: appPreviewsTable.deployKey })
    .from(appPreviewsTable)
    .innerJoin(appsTable, eq(appsTable.id, appPreviewsTable.appId))
    .where(
      and(
        eq(appsTable.teamId, teamId),
        eq(appsTable.serverId, serverId),
        isNull(appPreviewsTable.tornDownAt),
      ),
    );
  return [
    ...new Set([
      ...[...apps, ...dbs].filter((w) => w.teamId === teamId).map(appNetwork),
      ...previews.map((p) => previewNetwork(p.deployKey)),
    ]),
  ].sort();
}

/** Every server the team runs something on, or was last measured on. */
export async function teamServerIds(teamId: string): Promise<string[]> {
  const db = getDb();
  const [apps, dbs, sampled] = await Promise.all([
    db
      .selectDistinct({ id: appsTable.serverId })
      .from(appsTable)
      .where(eq(appsTable.teamId, teamId)),
    db
      .selectDistinct({ id: databasesTable.serverId })
      .from(databasesTable)
      .where(eq(databasesTable.teamId, teamId)),
    db
      .select({ id: teamServerUsage.serverId })
      .from(teamServerUsage)
      .where(eq(teamServerUsage.teamId, teamId)),
  ]);
  return [...new Set([...apps, ...dbs, ...sampled].map((r) => r.id))];
}
