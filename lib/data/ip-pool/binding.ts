import "server-only";

import {
  and,
  asc,
  eq,
  inArray,
  isNotNull,
  isNull,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";

import { getDb, type DbTx } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { appPreviews as appPreviewsTable } from "../../db/schema/control-plane/deployments";
import {
  ipAssignments,
  ipPortsLeft,
  type PortsKind,
} from "../../db/schema/control-plane/network";
import { teamServerUsage } from "../../db/schema/control-plane/quotas";
import { appNetwork, previewNetwork } from "../../deploy/network";
import type { PortBinding } from "../../deploy/compose-stack/port-binding";
import { parseHostAddress } from "../../host-address";
import { isLoopbackIp, isWildcardIp } from "../../deploy/domains";
import { isHostingProfile } from "../hosting/profile";
import { serverWildcardIp, type AddressedServer } from "../servers/addresses";

export type PoolKind = "shared" | "dedicated";
export const POOL_KINDS: readonly PoolKind[] = ["shared", "dedicated"];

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
  const mine = usableBy(held, app);
  const own = mine.filter((h) => h.appId != null);
  return (own.length ? own : mine).map((h) => h.address);
}

/** The ones an App's ports may name: its team's, and its own while it is in the team they were given to. */
export function usableBy(
  held: HeldAddress[],
  app: Pick<BindingApp, "id" | "teamId">,
): HeldAddress[] {
  return held.filter(
    (h) => h.teamId === app.teamId && (h.appId ?? app.id) === app.id,
  );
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

/** The first address of each family, else the host's own (empty). */
export function pickEgress(mine: string[]): Egress {
  const pick = (family: "ipv4" | "ipv6") =>
    mine.find((a) => familyOf(a) === family) ?? "";
  return { ipv4: pick("ipv4"), ipv6: pick("ipv6") };
}

/** An address as a compose short port syntax takes it: IPv6 in brackets. */
export function portHost(address: string): string {
  return familyOf(address) === "ipv6" ? `[${address}]` : address;
}

/** What a compose stack's ports bind to at a render; undefined outside hosting on a server that never gave an address out. */
export async function portBindingFor(
  app: BindingApp,
): Promise<PortBinding | undefined> {
  const held = await heldOn(app.serverId);
  const owned = usableBy(held, app).map((h) => h.address);
  const released = (await everGivenOn(app.serverId)).filter(
    (a) => !owned.includes(a),
  );
  const required = await isHostingProfile();
  if (!required && owned.length === 0 && released.length === 0)
    return undefined;
  return {
    address: addressesOfApp(held, app)[0] ?? null,
    owned,
    required,
    drop: true,
    released,
  };
}

const waiter = (kind: PortsKind, id: string) =>
  and(eq(ipPortsLeft.kind, kind), eq(ipPortsLeft.workloadId, id));

/** The released addresses that wait on a workload. */
export const waitsOn = (kind: PortsKind, id: string): SQL =>
  inArray(
    ipAssignments.id,
    getDb()
      .select({ id: ipPortsLeft.assignmentId })
      .from(ipPortsLeft)
      .where(waiter(kind, id)),
  );

// A render says nothing of the server an App is still leaving.
async function freedByRender(
  kind: PortsKind,
  id: string,
): Promise<SQL | undefined> {
  const [app] =
    kind === "app"
      ? await getDb()
          .select({
            on: appsTable.serverId,
            from: appsTable.migrateFromServerId,
          })
          .from(appsTable)
          .where(eq(appsTable.id, id))
      : [];
  const leaving = app && app.from !== app.on ? app.from : null;
  return leaving ? ne(ipAssignments.serverId, leaving) : undefined;
}

/** The releases that wait on this workload's next render, which must then re-apply the whole stack: a failed one leaves its file ahead of its containers. */
export async function releasesWaitingOn(
  kind: PortsKind,
  id: string,
): Promise<string[]> {
  const rows = await getDb()
    .select({ id: ipAssignments.id })
    .from(ipAssignments)
    .where(and(waitsOn(kind, id), await freedByRender(kind, id)));
  return rows.map((r) => r.id);
}

/** A workload just rendered its ports on what its team holds now: no released address waits on it anymore, or none of those `which` picks. */
export async function portsMovedOff(
  kind: PortsKind,
  id: string,
  which?: SQL,
): Promise<void> {
  await stopWaiting(kind, id, and(await freedByRender(kind, id), which));
}

/** Takes a workload off the releases `which` picks. */
export async function stopWaiting(
  kind: PortsKind,
  id: string,
  which: SQL | undefined,
): Promise<void> {
  const db = getDb();
  await db
    .delete(ipPortsLeft)
    .where(
      and(
        waiter(kind, id),
        inArray(
          ipPortsLeft.assignmentId,
          db.select({ id: ipAssignments.id }).from(ipAssignments).where(which),
        ),
      ),
    );
}

/** Every address ever given to somebody on that server (kept 24 months). */
export async function everGivenOn(serverId: string): Promise<string[]> {
  const rows = await getDb()
    .selectDistinct({ address: ipAssignments.address })
    .from(ipAssignments)
    .where(eq(ipAssignments.serverId, serverId));
  return rows.map((r) => r.address);
}

/** The addresses its team, or the App itself, gave back on its server (kept 24 months). */
export async function releasedOn(app: BindingApp): Promise<string[]> {
  const rows = await getDb()
    .selectDistinct({ address: ipAssignments.address })
    .from(ipAssignments)
    .where(
      and(
        eq(ipAssignments.serverId, app.serverId),
        eq(ipAssignments.teamId, app.teamId),
        or(isNull(ipAssignments.appId), eq(ipAssignments.appId, app.id)),
        isNotNull(ipAssignments.releasedAt),
      ),
    );
  return rows.map((r) => r.address);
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
        and(
          eq(appsTable.teamId, teamId),
          // One still leaving the server has its old stack there.
          or(
            eq(appsTable.serverId, serverId),
            eq(appsTable.migrateFromServerId, serverId),
          ),
        ),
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
        sql`coalesce(${appPreviewsTable.serverId}, ${appsTable.previewServerId}, ${appsTable.serverId}) = ${serverId}`,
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

/** The other way round: every team `teamServerIds` answers this server for. */
export async function serverTeamIds(serverId: string): Promise<string[]> {
  const db = getDb();
  const rows = await Promise.all(
    [appsTable, databasesTable, teamServerUsage].map((t) =>
      db
        .selectDistinct({ id: t.teamId })
        .from(t)
        .where(eq(t.serverId, serverId)),
    ),
  );
  return [...new Set(rows.flat().map((r) => r.id))];
}
