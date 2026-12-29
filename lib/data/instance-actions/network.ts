import "server-only";

import { and, eq, isNotNull } from "drizzle-orm";

import { getDb } from "../../db/client";
import { ipAssignments } from "../../db/schema/control-plane/network";
import { notFound } from "../../extensions/host/v1";
import { assignAddressAs } from "../ip-pool/assign";
import { releaseAddressAs } from "../ip-pool/release";
import { heldOn, poolLock } from "../ip-pool/binding";
import {
  cleanPoolAddress,
  readAddressPool,
  readIpHistory,
  writePoolAddress,
} from "../ip-pool/pool";
import { readSubnets, removeSubnet, writeSubnet } from "../ip-pool/subnets";
import { appState } from "../team-lifecycle/app-suspension";
import { requireInstanceBadge } from "./gate";
import { onceSaved, whenFree } from "./on-saved";
import type { InstanceRunners } from "./runners";

const ACCEPTED = { accepted: true as const };

const released = (assignmentId: string) =>
  getDb().$count(
    ipAssignments,
    and(
      eq(ipAssignments.id, assignmentId),
      isNotNull(ipAssignments.releasedAt),
    ),
  );

export const networkActions: InstanceRunners<
  | "ip.pool.read"
  | "ip.pool.set"
  | "ip.subnets.read"
  | "ip.subnets.set"
  | "ip.subnets.remove"
  | "ip.assign"
  | "ip.release"
  | "ip.history"
> = {
  "ip.pool.read": async ({ serverId }) => {
    requireInstanceBadge("manage_ip_pool");
    return readAddressPool(serverId);
  },
  "ip.pool.set": async ({ serverId, address, kind }, { actor }) => {
    requireInstanceBadge("manage_ip_pool");
    await writePoolAddress(serverId, address, kind, { actor });
    return null;
  },
  "ip.subnets.read": async ({ serverId }) => {
    requireInstanceBadge("manage_ip_pool");
    return readSubnets(serverId);
  },
  "ip.subnets.set": async (input, { actor }) => {
    requireInstanceBadge("manage_ip_pool");
    await whenFree(poolLock(input.serverId));
    await writeSubnet(input, { actor });
    return null;
  },
  "ip.subnets.remove": async ({ serverId, cidr }, { actor }) => {
    requireInstanceBadge("manage_ip_pool");
    await whenFree(poolLock(serverId));
    await removeSubnet(serverId, cidr, { actor });
    return null;
  },
  "ip.assign": async ({ billingClientRef, ...input }, { actor }) => {
    requireInstanceBadge("manage_ip_pool");
    if (input.appId && (await appState(input.appId)).teamId !== input.teamId)
      throw notFound("App");
    await whenFree(poolLock(input.serverId));
    const address = cleanPoolAddress(input.address);
    const again = (await heldOn(input.serverId)).find(
      (h) =>
        h.address === address &&
        h.teamId === input.teamId &&
        h.appId === (input.appId ?? null),
    );
    if (again) return { ...ACCEPTED, assignmentId: again.id };
    return onceSaved(`ip.assign of ${input.address}`, (saved) =>
      assignAddressAs(input, {
        actor,
        billingClientRef,
        onSaved: (assignmentId) => saved({ ...ACCEPTED, assignmentId }),
      }),
    );
  },
  "ip.release": async ({ assignmentId }, { actor }) => {
    requireInstanceBadge("manage_ip_pool");
    const [held] = await getDb()
      .select({ serverId: ipAssignments.serverId })
      .from(ipAssignments)
      .where(eq(ipAssignments.id, assignmentId));
    if (held) await whenFree(poolLock(held.serverId));
    if (held && (await released(assignmentId))) return ACCEPTED;
    return onceSaved(`ip.release of ${assignmentId}`, (saved) =>
      releaseAddressAs(assignmentId, {
        actor,
        onSaved: () => saved(ACCEPTED),
      }),
    );
  },
  "ip.history": async (filter) => {
    requireInstanceBadge("manage_ip_pool");
    return readIpHistory(filter);
  },
};
