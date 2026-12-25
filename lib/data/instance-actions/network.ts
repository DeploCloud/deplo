import "server-only";

import { notFound } from "../../extensions/host/v1";
import { assignAddressAs, releaseAddressAs } from "../ip-pool/assign";
import {
  readAddressPool,
  readIpHistory,
  writePoolAddress,
} from "../ip-pool/pool";
import { appState } from "../team-lifecycle/app-suspension";
import { requireInstanceBadge } from "./gate";
import { onceSaved } from "./on-saved";
import type { InstanceRunners } from "./runners";

const ACCEPTED = { accepted: true as const };

export const networkActions: InstanceRunners<
  "ip.pool.read" | "ip.pool.set" | "ip.assign" | "ip.release" | "ip.history"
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
  "ip.assign": async ({ billingClientRef, ...input }, { actor }) => {
    requireInstanceBadge("manage_ip_pool");
    if (input.appId && (await appState(input.appId)).teamId !== input.teamId)
      throw notFound("App");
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
