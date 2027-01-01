import "server-only";

import type { AgentConnection } from "./connection";
import { STACK_DEADLINE_MS } from "./deadlines";
import { unary, type AgentChannel } from "./mtls-channel";

export function quotaRpc(
  channel: AgentChannel,
): Pick<
  AgentConnection,
  "teamUsage" | "applyTeamBandwidth" | "removeTeamBandwidth"
> {
  const { client } = channel;
  return {
    async teamUsage(teamIds) {
      const resp = await unary(
        client.teamUsage.bind(client),
        { teamIds },
        STACK_DEADLINE_MS,
      );
      return resp.teams;
    },
    applyTeamBandwidth(req) {
      return unary(
        client.applyTeamBandwidth.bind(client),
        req,
        STACK_DEADLINE_MS,
      );
    },
    async removeTeamBandwidth(teamId) {
      await unary(
        client.removeTeamBandwidth.bind(client),
        { teamId },
        STACK_DEADLINE_MS,
      );
    },
  };
}
