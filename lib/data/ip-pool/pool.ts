import "server-only";

import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
} from "drizzle-orm";

import { getDb, type DbTx } from "../../db/client";
import {
  ipAssignments,
  ipPortsLeft,
  serverIpAddresses,
} from "../../db/schema/control-plane/network";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import { parseHostAddress } from "../../host-address";
import { isLoopbackIp, isPrivateIpv4 } from "../../deploy/domains";
import { nowIso } from "../../ids";
import { requireActiveTeamId, requireInstanceAdmin } from "../../membership";
import { activityText } from "../../i18n/activity-text";
import { userError } from "../../i18n/user-error";
import { connectAgent } from "../../infra/agent-client/connect";
import {
  HOST_ADDRESSES_CAPABILITY,
  IP_BIND_CAPABILITY,
  NETWORK_EGRESS_CAPABILITY,
} from "../../infra/agent-client/hello-capabilities";
import { recordActivity } from "../activity";
import { assertHostingProfile } from "../hosting/profile";
import { teamSmtpOpen } from "../hosting/smtp";
import { getServerById } from "../servers/roster";
import { serverAddresses, usualAddresses } from "../servers/addresses";
import { freeIn, isInside } from "../../infra/ip-subnet";
import { heldOn, POOL_KINDS, type PoolKind } from "./binding";
import { subnetsOn } from "./subnet-rules";

// More than one order asks for, of a subnet that may hold 2^64.
const FREE_LISTED = 256;

export interface PoolAddressDTO {
  address: string;
  family: "ipv4" | "ipv6";
  /** null: the server has it, but it is not in the pool. */
  kind: PoolKind | null;
  /** The server agent reports it on the server right now. */
  onServer: boolean;
  /** The server goes out from it, and so does every team with no address of its own there. */
  usual: boolean;
  /** The subnet it is in. A dedicated one also lists its first free addresses, on the server only once given. */
  subnet: string | null;
  holder: {
    assignmentId: string;
    teamId: string;
    teamName: string;
    appId: string | null;
    appName: string | null;
    assignedAt: string;
  } | null;
}

export async function serverAddressPool(
  serverId: string,
): Promise<PoolAddressDTO[]> {
  await requireInstanceAdmin();
  return readAddressPool(serverId);
}

/** Ungated, for the hosting engine too: the caller holds its own gate. */
export async function readAddressPool(
  serverId: string,
): Promise<PoolAddressDTO[]> {
  const server = await getServerById(serverId);
  if (!server) throw userError("apps.server.notFound");
  const [rows, live, held, names, subnets] = await Promise.all([
    getDb()
      .select()
      .from(serverIpAddresses)
      .where(eq(serverIpAddresses.serverId, serverId))
      .orderBy(asc(serverIpAddresses.createdAt)),
    serverAddresses(server).catch(() => ({
      v4: [],
      v6: [],
      usual: [] as string[],
    })),
    heldOn(serverId),
    getDb()
      .select({
        id: ipAssignments.id,
        teamName: ipAssignments.teamName,
        appName: ipAssignments.appName,
        assignedAt: ipAssignments.assignedAt,
      })
      .from(ipAssignments)
      .where(eq(ipAssignments.serverId, serverId)),
    subnetsOn(serverId),
  ]);
  const onServer = new Set([...live.v4, ...live.v6, ...live.usual]);
  const known = new Set([
    ...rows.map((r) => r.address),
    ...onServer,
    ...held.map((h) => h.address),
  ]);
  const all = [
    ...known,
    ...subnets
      .filter((s) => s.use === "dedicated")
      .flatMap((s) => freeIn(s, known, FREE_LISTED)),
  ];
  return all.flatMap((address) => {
    const family = parseHostAddress(address)?.kind;
    if (family !== "ipv4" && family !== "ipv6") return [];
    const h = held.find((x) => x.address === address);
    const named = h && names.find((n) => n.id === h.id);
    const said = rows.find((r) => r.address === address)?.kind;
    const usual = live.usual.includes(address);
    const subnet = subnets.find((s) => isInside(s, address));
    const followed = h
      ? "dedicated"
      : subnet?.use === "shared" || (subnet?.use === "dedicated" && !usual)
        ? subnet.use
        : null;
    return [
      {
        address,
        family,
        kind: (said === "left_out"
          ? null
          : (said ?? followed)) as PoolKind | null,
        // The server agent lists no private address, so a held one is never called missing.
        onServer: onServer.has(address) || (!!h && isPrivateIpv4(address)),
        usual,
        subnet: subnet?.cidr ?? null,
        holder:
          h && named
            ? {
                assignmentId: h.id,
                teamId: h.teamId,
                teamName: named.teamName,
                appId: h.appId,
                appName: named.appName,
                assignedAt: named.assignedAt,
              }
            : null,
      },
    ];
  });
}

export function cleanPoolAddress(raw: string): string {
  const p = parseHostAddress(raw);
  if (
    (p?.kind !== "ipv4" && p?.kind !== "ipv6") ||
    (p.kind === "ipv4" && isLoopbackIp(p.host)) ||
    p.host === "::1" ||
    p.host === "0.0.0.0" ||
    p.host === "::"
  )
    throw userError("servers.ipPool.notAnAddress", { address: raw });
  return p.host;
}

/** Puts an address in the pool as a kind, or takes it out (null). An address a team holds stays dedicated. */
export async function setPoolAddress(
  serverId: string,
  rawAddress: string,
  kind: PoolKind | null,
): Promise<void> {
  await requireInstanceAdmin();
  // Taking one out stays open: a standard Deplo could put them in until 1.0.1.
  if (kind) await assertHostingProfile();
  await storePoolAddress(serverId, rawAddress, kind);
}

/** Ungated, for the hosting engine: the caller holds its own gate. One Activity per change. */
export async function writePoolAddress(
  serverId: string,
  rawAddress: string,
  kind: PoolKind | null,
  opts: { actor: string },
): Promise<void> {
  const changed = await storePoolAddress(serverId, rawAddress, kind);
  if (!changed) return;
  await recordActivity(
    "instance",
    kind
      ? activityText("instance.ipPoolSet", { ...changed, kind })
      : activityText("instance.ipPoolRemoved", changed),
    opts.actor,
  );
}

// The address and its server's name, or null when the pool already said so.
async function storePoolAddress(
  serverId: string,
  rawAddress: string,
  kind: PoolKind | null,
): Promise<{ address: string; server: string } | null> {
  if (kind && !POOL_KINDS.includes(kind))
    throw userError("servers.ipPool.kindInvalid");
  const address = cleanPoolAddress(rawAddress);
  const server = await getServerById(serverId);
  if (!server) throw userError("apps.server.notFound");
  if (
    kind !== "dedicated" &&
    (await heldOn(serverId)).some((h) => h.address === address)
  )
    throw userError("servers.ipPool.held", { address });
  // One team's address would also carry what everybody on a shared one sends out.
  if (
    kind === "dedicated" &&
    (await serverAddresses(server)).usual.includes(address)
  )
    throw userError("servers.ipPool.usual", { address, server: server.name });
  const db = getDb();
  const change = { address, server: server.name };
  const subnet = (await subnetsOn(serverId)).find((s) => isInside(s, address));
  if (subnet && !kind) return put("left_out");
  // What its subnet says already needs no row.
  if (!kind || (subnet && (subnet.use === "shared") === (kind === "shared"))) {
    const gone = await db
      .delete(serverIpAddresses)
      .where(
        and(
          eq(serverIpAddresses.serverId, serverId),
          eq(serverIpAddresses.address, address),
        ),
      )
      .returning({ address: serverIpAddresses.address });
    return gone.length ? change : null;
  }
  return put(kind);

  async function put(kind: PoolKind | "left_out") {
    const set = await db
      .insert(serverIpAddresses)
      .values({ serverId, address, kind, createdAt: nowIso() })
      .onConflictDoUpdate({
        target: [serverIpAddresses.serverId, serverIpAddresses.address],
        set: { kind },
        setWhere: ne(serverIpAddresses.kind, kind),
      })
      .returning({ address: serverIpAddresses.address });
    return set.length ? change : null;
  }
}

/** Binds only on a server that can also send the team's traffic out from it, at assign and at every deploy. */
export async function bindOn(
  serverId: string,
  serverName: string,
  address: string,
): Promise<void> {
  const conn = await connectAgent(serverId);
  try {
    const hello = await conn.hello();
    const { capabilities } = hello;
    // Asked again: with the server off, the pool took any address as dedicated.
    if (
      capabilities.includes(HOST_ADDRESSES_CAPABILITY) &&
      usualAddresses(hello).includes(address)
    )
      throw userError("servers.ipPool.usual", { address, server: serverName });
    if (!capabilities.includes(IP_BIND_CAPABILITY))
      throw userError("servers.ipPool.agentTooOld");
    if (!capabilities.includes(NETWORK_EGRESS_CAPABILITY))
      throw userError("servers.ipPool.dockerTooOld");
    await conn.bindAddress({ address, interface: "" });
  } catch (e) {
    if ((e as { key?: string }).key) throw e;
    throw userError("servers.ipPool.bindFailed", {
      address,
      server: serverName,
    });
  } finally {
    conn.close();
  }
}

export interface IpAssignmentDTO {
  id: string;
  serverId: string;
  address: string;
  teamId: string;
  teamName: string;
  appId: string | null;
  appName: string | null;
  billingClientRef: string | null;
  assignedBy: string;
  assignedAt: string;
  releasedBy: string | null;
  releasedAt: string | null;
}

const IP_ASSIGNMENT_KEEP_MONTHS = 24;

export async function ipAssignmentHistory(filter: {
  serverId?: string | null;
  address?: string | null;
}): Promise<IpAssignmentDTO[]> {
  await requireInstanceAdmin();
  return readIpHistory(filter);
}

/** Ungated, for the hosting engine too: the caller holds its own gate. */
export async function readIpHistory(filter: {
  serverId?: string | null;
  address?: string | null;
}): Promise<IpAssignmentDTO[]> {
  const where = [];
  if (filter.serverId) where.push(eq(ipAssignments.serverId, filter.serverId));
  if (filter.address)
    where.push(eq(ipAssignments.address, cleanPoolAddress(filter.address)));
  return getDb()
    .select()
    .from(ipAssignments)
    .where(and(...where))
    .orderBy(desc(ipAssignments.assignedAt))
    .limit(200);
}

/** A server that goes takes its addresses with it: nobody holds them any more, and nothing waits on them. */
export async function closeAssignmentsOn(
  serverId: string,
  actor: string,
  tx: DbTx,
): Promise<void> {
  await tx
    .delete(ipPortsLeft)
    .where(
      inArray(
        ipPortsLeft.assignmentId,
        tx
          .select({ id: ipAssignments.id })
          .from(ipAssignments)
          .where(eq(ipAssignments.serverId, serverId)),
      ),
    );
  await tx
    .update(ipAssignments)
    .set({ releasedAt: nowIso(), releasedBy: actor })
    .where(
      and(
        eq(ipAssignments.serverId, serverId),
        isNull(ipAssignments.releasedAt),
      ),
    );
}

/** The maintenance sweep: an assignment released 24 months ago is forgotten. */
export async function sweepIpAssignments(now = new Date()): Promise<number> {
  const cutoff = new Date(now);
  cutoff.setMonth(cutoff.getMonth() - IP_ASSIGNMENT_KEEP_MONTHS);
  const gone = await getDb()
    .delete(ipAssignments)
    .where(
      and(
        isNotNull(ipAssignments.releasedAt),
        lt(ipAssignments.releasedAt, cutoff.toISOString()),
      ),
    )
    .returning({ id: ipAssignments.id });
  return gone.length;
}

export interface TeamNetworkDTO {
  addresses: {
    address: string;
    serverName: string;
    appName: string | null;
    /** What to leave it by, when it is of a subnet of the team's. */
    assignmentId: string | null;
  }[];
  smtpOpen: boolean;
}

/** What the active team sees of its network: its dedicated addresses, and whether port 25 is open. */
export async function teamNetwork(): Promise<TeamNetworkDTO> {
  const teamId = await requireActiveTeamId();
  const rows = await getDb()
    .select({
      id: ipAssignments.id,
      serverId: ipAssignments.serverId,
      address: ipAssignments.address,
      serverName: serversTable.name,
      appName: ipAssignments.appName,
    })
    .from(ipAssignments)
    .innerJoin(serversTable, eq(serversTable.id, ipAssignments.serverId))
    .where(
      and(eq(ipAssignments.teamId, teamId), isNull(ipAssignments.releasedAt)),
    )
    .orderBy(asc(ipAssignments.assignedAt));
  const own = rows.length
    ? (await subnetsOn()).filter((s) => s.teamId === teamId)
    : [];
  const addresses = rows.map(({ id, serverId, ...a }) => ({
    ...a,
    assignmentId: own.some(
      (s) => s.serverId === serverId && isInside(s, a.address),
    )
      ? id
      : null,
  }));
  return { addresses, smtpOpen: await teamSmtpOpen(teamId) };
}
