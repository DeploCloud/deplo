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
  teamNetworksOn,
  type Egress,
  type HeldAddress,
} from "./binding";

/** Every network of the team leaves from the team's first address; an App's own address wins on its network. */
export async function teamEgressPlan(
  serverId: string,
  teamId: string,
  held: HeldAddress[],
): Promise<Map<string, Egress>> {
  const mine = held.filter((h) => h.teamId === teamId);
  const base = pickEgress(
    mine.filter((h) => h.appId == null).map((h) => h.address),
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
    plan.set(appNetwork({ ...app, teamId }), pickEgress(addresses));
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

/** Before a deploy: a network with its own address leaves from it; any other is left alone. */
export async function prepareDeployNetwork(
  capabilities: readonly string[],
  opts: { serverId: string; appId: string; network: string },
): Promise<void> {
  const [app] = await getDb()
    .select({ teamId: appsTable.teamId })
    .from(appsTable)
    .where(eq(appsTable.id, opts.appId));
  if (!app) return;
  const held = (await heldOn(opts.serverId)).filter(
    (h) => h.teamId === app.teamId,
  );
  if (held.length === 0) return;
  const egress = (await teamEgressPlan(opts.serverId, app.teamId, held)).get(
    opts.network,
  );
  if (!egress?.ipv4 && !egress?.ipv6) return;
  if (!capabilities.includes(NETWORK_EGRESS_CAPABILITY))
    throw userError("servers.ipPool.dockerTooOld");
  const conn = await connectAgent(opts.serverId);
  try {
    await conn.setNetworkEgress({ network: opts.network, ...egress });
  } finally {
    conn.close();
  }
}
