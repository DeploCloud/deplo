import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { NETWORK_EGRESS_CAPABILITY } from "../../infra/agent-client/hello-capabilities";
import { appNetwork } from "../../deploy/network";
import { userError } from "../../i18n/user-error";
import { connectAgent } from "../../infra/agent-client/connect";
import {
  heldOn,
  pickEgress,
  serverEgressAddresses,
  serverHasPool,
  teamNetworksOn,
  type Egress,
  type HeldAddress,
} from "./binding";

// DEP-283: every network of a team leaves from the team's address; an App's own address wins on its network.
export async function teamEgressPlan(
  serverId: string,
  teamId: string,
  held: HeldAddress[],
): Promise<Map<string, Egress>> {
  const shared = await serverEgressAddresses(serverId);
  const mine = held.filter((h) => h.teamId === teamId);
  const base = pickEgress(
    mine.filter((h) => h.appId == null).map((h) => h.address),
    shared,
  );
  const plan = new Map<string, Egress>();
  for (const n of await teamNetworksOn(teamId, serverId)) plan.set(n, base);
  const own = mine.filter((h) => h.appId != null);
  if (own.length === 0) return plan;
  const rows = await getDb()
    .select({ id: appsTable.id, environmentId: appsTable.environmentId })
    .from(appsTable)
    .where(
      and(
        eq(appsTable.teamId, teamId),
        inArray(
          appsTable.id,
          own.map((h) => h.appId!),
        ),
      ),
    );
  for (const app of rows) {
    const addresses = own
      .filter((h) => h.appId === app.id)
      .map((h) => h.address);
    plan.set(appNetwork({ ...app, teamId }), pickEgress(addresses, shared));
  }
  return plan;
}

/** Applies the plan on the server; a network that is not there yet takes it at its next deploy. */
export async function applyEgressPlan(
  conn: AgentConnection,
  plan: Map<string, Egress>,
): Promise<void> {
  for (const [network, egress] of plan)
    await conn.setNetworkEgress({ network, ...egress });
}

/** Before a deploy: the network leaves from its address. */
export async function prepareDeployNetwork(
  capabilities: readonly string[],
  opts: { serverId: string; appId: string; network: string },
): Promise<void> {
  const [app] = await getDb()
    .select({ teamId: appsTable.teamId })
    .from(appsTable)
    .where(eq(appsTable.id, opts.appId));
  if (!app) return;
  const held = await heldOn(opts.serverId);
  if (held.length === 0 && !(await serverHasPool(opts.serverId))) return;
  const plan = await teamEgressPlan(opts.serverId, app.teamId, held);
  const egress =
    plan.get(opts.network) ??
    pickEgress([], await serverEgressAddresses(opts.serverId));
  if (!capabilities.includes(NETWORK_EGRESS_CAPABILITY)) {
    if (egress.ipv4 || egress.ipv6)
      throw userError("servers.ipPool.agentTooOld");
    return;
  }
  const conn = await connectAgent(opts.serverId);
  try {
    await conn.setNetworkEgress({ network: opts.network, ...egress });
  } finally {
    conn.close();
  }
}
