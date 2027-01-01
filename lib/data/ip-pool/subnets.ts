import "server-only";

import { and, asc, eq, inArray, isNull } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import {
  ipAssignments,
  serverIpAddresses,
  serverIpSubnets,
  type SubnetUse,
} from "../../db/schema/control-plane/network";
import { actorName } from "../../auth/current-user";
import { isPrivateIpv4, isWildcardIp } from "../../deploy/domains";
import { activityText } from "../../i18n/activity-text";
import { userError } from "../../i18n/user-error";
import { nowIso } from "../../ids";
import {
  addressAt,
  freeIn,
  isInside,
  overlap,
  parseSubnet,
  type Subnet,
} from "../../infra/ip-subnet";
import {
  reachesWholeTeam,
  requireActiveTeamId,
  requireCapability,
} from "../../membership";
import { recordActivity } from "../activity";
import { assertHostingProfile } from "../hosting/profile";
import { withKeyedLock } from "../keyed-mutex";
import { requireAppCapability } from "../node-access";
import { serverAddresses } from "../servers/addresses";
import { getServerById, listAllServers } from "../servers/roster";
import { assignAddressAs } from "./assign";
import { releaseAddressAs } from "./release";
import { heldOn, poolLock, type HeldAddress } from "./binding";
import { cleanPoolAddress } from "./pool";
import { mayGive, subnetsOn, type PlacedSubnet } from "./subnet-rules";

/** What one team may take of its subnets on a server: each address is one more on the host's interface. */
const MOST_HELD = 256;
const COUNTABLE = BigInt(2) ** BigInt(32);

interface IpSubnetDTO {
  cidr: string;
  family: "ipv4" | "ipv6";
  use: SubnetUse;
  team: { id: string; name: string } | null;
  leftOut: string[];
  size: number | null;
  held: number;
  nextFree: string | null;
}

/** Ungated: the caller holds its own gate. */
export async function readSubnets(serverId: string): Promise<IpSubnetDTO[]> {
  const server = await getServerById(serverId);
  if (!server) throw userError("apps.server.notFound");
  const [subnets, held, rows, { usual }] = await Promise.all([
    subnetsOn(serverId),
    heldOn(serverId),
    getDb()
      .select({
        address: serverIpAddresses.address,
        kind: serverIpAddresses.kind,
      })
      .from(serverIpAddresses)
      .where(eq(serverIpAddresses.serverId, serverId))
      .orderBy(asc(serverIpAddresses.createdAt)),
    serverAddresses(server).catch(() => ({ usual: [] as string[] })),
  ]);
  const names = await teamNames(subnets.flatMap((s) => s.teamId ?? []));
  return subnets.map((s) => {
    const { free, size, mine } = room(s, held, rows, usual);
    return {
      cidr: s.cidr,
      family: s.family,
      use: s.use,
      team:
        s.teamId === null
          ? null
          : { id: s.teamId, name: names.get(s.teamId) ?? "" },
      leftOut: rows
        .filter((r) => r.kind === "left_out" && isInside(s, r.address))
        .map((r) => r.address),
      size,
      held: mine.length,
      nextFree: s.use === "shared" ? null : (free[0] ?? null),
    };
  });
}

function room(
  s: Subnet,
  held: HeldAddress[],
  rows: { address: string; kind: string }[],
  usual: string[],
) {
  const mine = held.filter((h) => isInside(s, h.address));
  const never = new Set(
    [
      ...rows.filter((r) => r.kind !== "dedicated").map((r) => r.address),
      ...usual,
    ].filter((a) => isInside(s, a)),
  );
  const count = s.size - BigInt(never.size);
  return {
    mine,
    size: count < COUNTABLE ? Number(count) : null,
    free: freeIn(s, new Set([...never, ...mine.map((h) => h.address)]), 1),
  };
}

async function teamNames(ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const rows = await getDb()
    .select({ id: teamsTable.id, name: teamsTable.name })
    .from(teamsTable)
    .where(inArray(teamsTable.id, ids));
  return new Map(rows.map((r) => [r.id, r.name]));
}

function read(raw: string): Subnet {
  const s = parseSubnet(raw);
  if (!s) throw userError("servers.ipPool.notASubnet", { cidr: raw });
  // Refuses what no server can hand out, such as the loopback.
  cleanPoolAddress(addressAt(s, s.size > BigInt(1) ? BigInt(1) : BigInt(0)));
  return s;
}

const usedBy = async (serverId: string, s: Subnet) =>
  (await heldOn(serverId)).filter((h) => isInside(s, h.address)).length;

/** Adds a subnet to a server, or changes its use. Ungated: the caller holds its own gate. */
export async function writeSubnet(
  input: {
    serverId: string;
    cidr: string;
    use: SubnetUse;
    teamId?: string | null;
  },
  opts: { actor: string },
): Promise<void> {
  const { serverId, use } = input;
  const teamId = use === "team" ? (input.teamId ?? null) : null;
  const subnet = read(input.cidr);
  const { cidr } = subnet;
  const server = await getServerById(serverId);
  if (!server) throw userError("apps.server.notFound");
  const team = teamId && (await teamNames([teamId])).get(teamId);
  if (teamId && team === undefined) throw userError("teams.notFound");
  // One lock for every server too: two of them could take the same block at once.
  const changed = await withKeyedLock("ip-subnets", () =>
    withKeyedLock(poolLock(serverId), async () => {
      const db = getDb();
      const all = await db.select().from(serverIpSubnets);
      const now = all.find((s) => s.serverId === serverId && s.cidr === cidr);
      if (now?.use === use && now.teamId === teamId) return false;
      const other = all.find(
        (s) => s !== now && overlap(parseSubnet(s.cidr)!, subnet),
      );
      if (other)
        throw userError("servers.ipPool.subnetOverlaps", {
          cidr,
          other: other.cidr,
          server:
            (await listAllServers()).find((s) => s.id === other.serverId)
              ?.name ?? "",
        });
      const count = await usedBy(serverId, subnet);
      // A new one may take in what was given one by one before.
      if (count && (now || use !== "dedicated"))
        throw userError("servers.ipPool.subnetInUse", { cidr, count });
      const inside = (
        await db
          .select()
          .from(serverIpAddresses)
          .where(eq(serverIpAddresses.serverId, serverId))
      ).filter((r) => isInside(subnet, r.address));
      // Each follows its subnet now, but for what everybody shares.
      const follow = inside.filter(
        (r) =>
          r.kind === "dedicated" || (r.kind === "shared" && use === "shared"),
      );
      const leftOut = now ? [] : await edges(server, subnet);
      await db.transaction(async (tx) => {
        await tx
          .insert(serverIpSubnets)
          .values({ serverId, cidr, use, teamId, createdAt: nowIso() })
          .onConflictDoUpdate({
            target: [serverIpSubnets.serverId, serverIpSubnets.cidr],
            set: { use, teamId },
          });
        await drop(
          tx,
          serverId,
          follow.map((r) => r.address),
        );
        if (leftOut.length)
          await tx
            .insert(serverIpAddresses)
            .values(
              leftOut.map((address) => ({
                serverId,
                address,
                kind: "left_out",
                createdAt: nowIso(),
              })),
            )
            .onConflictDoNothing();
      });
      return true;
    }),
  );
  if (!changed) return;
  await recordActivity(
    "instance",
    team
      ? activityText("instance.ipSubnetGiven", {
          cidr,
          server: server.name,
          team,
        })
      : activityText("instance.ipSubnetSet", {
          cidr,
          server: server.name,
          use,
        }),
    opts.actor,
  );
}

/** The network, the gateway and the broadcast, when the server is one of the subnet's own hosts: of a routed one every address is good. */
async function edges(
  server: NonNullable<Awaited<ReturnType<typeof getServerById>>>,
  s: Subnet,
): Promise<string[]> {
  if (s.size <= BigInt(2)) return [];
  const { usual } = await serverAddresses(server).catch(() => ({
    usual: [] as string[],
  }));
  // A private one says nothing of the public subnets: behind NAT they may be the server's own too.
  const told = usual.some((a) => isWildcardIp(a) && !isPrivateIpv4(a));
  if (told && !usual.some((a) => isInside(s, a))) return [];
  return (
    s.family === "ipv4"
      ? [BigInt(0), BigInt(1), s.size - BigInt(1)]
      : [BigInt(0), BigInt(1)]
  )
    .map((i) => addressAt(s, i))
    .filter((a) => !usual.includes(a));
}

async function drop(
  db: Pick<ReturnType<typeof getDb>, "delete">,
  serverId: string,
  addresses: string[],
): Promise<void> {
  if (!addresses.length) return;
  await db
    .delete(serverIpAddresses)
    .where(
      and(
        eq(serverIpAddresses.serverId, serverId),
        inArray(serverIpAddresses.address, addresses),
      ),
    );
}

/** Ungated: the caller holds its own gate. */
export async function removeSubnet(
  serverId: string,
  raw: string,
  opts: { actor: string },
): Promise<void> {
  const subnet = read(raw);
  const { cidr } = subnet;
  const server = await getServerById(serverId);
  if (!server) throw userError("apps.server.notFound");
  const gone = await withKeyedLock(poolLock(serverId), async () => {
    const count = await usedBy(serverId, subnet);
    if (count) throw userError("servers.ipPool.subnetInUse", { cidr, count });
    const db = getDb();
    const left = await db
      .select({ address: serverIpAddresses.address })
      .from(serverIpAddresses)
      .where(
        and(
          eq(serverIpAddresses.serverId, serverId),
          eq(serverIpAddresses.kind, "left_out"),
        ),
      );
    return db.transaction(async (tx) => {
      const rows = await tx
        .delete(serverIpSubnets)
        .where(
          and(
            eq(serverIpSubnets.serverId, serverId),
            eq(serverIpSubnets.cidr, cidr),
          ),
        )
        .returning({ cidr: serverIpSubnets.cidr });
      if (rows.length)
        await drop(
          tx,
          serverId,
          left.map((r) => r.address).filter((a) => isInside(subnet, a)),
        );
      return rows.length > 0;
    });
  });
  if (gone)
    await recordActivity(
      "instance",
      activityText("instance.ipSubnetRemoved", { cidr, server: server.name }),
      opts.actor,
    );
}

export interface TeamSubnetDTO {
  cidr: string;
  serverId: string;
  serverName: string;
  size: number | null;
  held: number;
  nextFree: string | null;
  /** The team's Apps on that server: only they can have one of its addresses. */
  apps: { id: string; name: string }[];
}

/** The subnets that are the active team's own, for whoever sees the whole team. */
export async function teamSubnets(): Promise<TeamSubnetDTO[]> {
  const teamId = await requireActiveTeamId();
  if (!(await reachesWholeTeam())) return [];
  const db = getDb();
  const mine = await db
    .select({ serverId: serverIpSubnets.serverId, cidr: serverIpSubnets.cidr })
    .from(serverIpSubnets)
    .where(eq(serverIpSubnets.teamId, teamId))
    .orderBy(asc(serverIpSubnets.createdAt), asc(serverIpSubnets.cidr));
  const serverIds = [...new Set(mine.map((s) => s.serverId))];
  const read = new Map(
    await Promise.all(
      serverIds.map(
        async (id) =>
          [id, await readSubnets(id), await getServerById(id)] as const,
      ),
    ).then((all) => all.map(([id, subnets, s]) => [id, { subnets, s }])),
  );
  const apps = serverIds.length
    ? await db
        .select({
          id: appsTable.id,
          name: appsTable.name,
          serverId: appsTable.serverId,
        })
        .from(appsTable)
        .where(
          and(
            eq(appsTable.teamId, teamId),
            inArray(appsTable.serverId, serverIds),
          ),
        )
        .orderBy(asc(appsTable.name))
    : [];
  return mine.flatMap(({ serverId, cidr }) => {
    const { subnets, s } = read.get(serverId)!;
    const subnet = subnets.find((x) => x.cidr === cidr);
    if (!subnet || !s) return [];
    return {
      cidr,
      serverId,
      serverName: s.name,
      size: subnet.size,
      held: subnet.held,
      nextFree: subnet.nextFree,
      apps: apps
        .filter((a) => a.serverId === serverId)
        .map(({ id, name }) => ({ id, name })),
    };
  });
}

/** Whoever may open an App's ports may choose their address: an App's own, or one for the whole team. */
async function requireAddressWriter(appId: string | null): Promise<string> {
  if (appId)
    return (await requireAppCapability(appId, "configure_apps")).teamId;
  const { teamId } = await requireCapability("configure_apps");
  if (!(await reachesWholeTeam()))
    throw userError("servers.ipPool.wholeTeamOnly");
  return teamId;
}

const ownSubnet = (subnets: PlacedSubnet[], address: string, teamId: string) =>
  subnets.find((s) => s.teamId === teamId && isInside(s, address));

/** The team takes an address of a subnet that is its own. */
export async function takeAddress(input: {
  serverId: string;
  address: string;
  appId: string | null;
}): Promise<string> {
  await assertHostingProfile();
  const teamId = await requireAddressWriter(input.appId);
  const address = cleanPoolAddress(input.address);
  const { serverId } = input;
  // The staff's own dedicated addresses are given, never taken.
  const subnet = ownSubnet(await subnetsOn(serverId), address, teamId);
  if (!subnet || !(await mayGive(serverId, address, teamId)))
    throw userError("servers.ipPool.notYours", { address });
  const held = (await heldOn(serverId)).filter((h) => h.teamId === teamId);
  if (held.length >= MOST_HELD)
    throw userError("servers.ipPool.subnetFull", { max: MOST_HELD });
  return assignAddressAs(
    { serverId, address, teamId, appId: input.appId },
    { actor: await actorName() },
  );
}

/** The team leaves an address of a subnet that is its own. */
export async function leaveAddress(assignmentId: string): Promise<void> {
  const teamId = await requireActiveTeamId();
  const [row] = await getDb()
    .select()
    .from(ipAssignments)
    .where(
      and(
        eq(ipAssignments.id, assignmentId),
        eq(ipAssignments.teamId, teamId),
        isNull(ipAssignments.releasedAt),
      ),
    );
  if (!row) throw userError("servers.ipPool.notAssigned");
  await requireAddressWriter(row.appId);
  if (!ownSubnet(await subnetsOn(row.serverId), row.address, teamId))
    throw userError("servers.ipPool.notYours", { address: row.address });
  await releaseAddressAs(assignmentId, { actor: await actorName() });
}
