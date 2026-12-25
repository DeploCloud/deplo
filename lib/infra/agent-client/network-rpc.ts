import "server-only";

import type { NetworkRpc } from "./connection";
import { STACK_DEADLINE_MS } from "./deadlines";
import { unary, type AgentChannel } from "./mtls-channel";

export function networkRpc(channel: AgentChannel): NetworkRpc {
  const { client } = channel;
  return {
    bindAddress(req) {
      return unary(client.bindAddress.bind(client), req, STACK_DEADLINE_MS);
    },
    unbindAddress(req) {
      return unary(client.unbindAddress.bind(client), req, STACK_DEADLINE_MS);
    },
    setNetworkEgress(req) {
      return unary(
        client.setNetworkEgress.bind(client),
        req,
        STACK_DEADLINE_MS,
      );
    },
    applyHostFirewall(req) {
      return unary(
        client.applyHostFirewall.bind(client),
        req,
        STACK_DEADLINE_MS,
      );
    },
    applyTeamSmtp(req) {
      return unary(client.applyTeamSmtp.bind(client), req, STACK_DEADLINE_MS);
    },
    auditHostReach(req) {
      return unary(client.auditHostReach.bind(client), req, STACK_DEADLINE_MS);
    },
    applyServerLogs(req) {
      return unary(client.applyServerLogs.bind(client), req, STACK_DEADLINE_MS);
    },
  };
}
