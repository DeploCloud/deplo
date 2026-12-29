import "server-only";

import { userError } from "../../i18n/user-error";
import { connectAgent } from "../../infra/agent-client/connect";
import {
  ADDRESS_USERS_CAPABILITY,
  NETWORK_EGRESS_CAPABILITY,
} from "../../infra/agent-client/hello-capabilities";
import { heldOn } from "./binding";
import {
  applyEgressPlan,
  egressOfNetworks,
  homeNetworks,
  teamEgressPlan,
} from "./egress";

/** The team's networks, and any other the server still sends out from the address: a stopped App stays on the network it left. */
export async function moveNetworks(
  serverId: string,
  teamId: string,
  address: string,
): Promise<void> {
  const held = await heldOn(serverId);
  const conn = await connectAgent(serverId);
  try {
    const { capabilities } = await conn.hello();
    const tells = capabilities.includes(ADDRESS_USERS_CAPABILITY);
    const { networks } = tells
      ? await conn.addressUsers({ address })
      : { networks: [] };
    const plan = new Map([
      ...(await egressOfNetworks(serverId, networks, held)),
      ...(await teamEgressPlan(
        serverId,
        teamId,
        held,
        tells ? [] : await homeNetworks(teamId),
      )),
    ]);
    if (plan.size === 0) return;
    if (!capabilities.includes(NETWORK_EGRESS_CAPABILITY))
      throw userError("servers.ipPool.dockerTooOld");
    await applyEgressPlan(conn, plan);
  } finally {
    conn.close();
  }
}

export async function unbind(serverId: string, address: string): Promise<void> {
  const conn = await connectAgent(serverId);
  try {
    await conn.unbindAddress({ address });
  } finally {
    conn.close();
  }
}
