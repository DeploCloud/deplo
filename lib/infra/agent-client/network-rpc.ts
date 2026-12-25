import "server-only";

import type { AgentConnection } from "./connection";
import { STACK_DEADLINE_MS } from "./deadlines";
import { unary, type AgentChannel } from "./mtls-channel";

export function networkRpc(
  channel: AgentChannel,
): Pick<AgentConnection, "bindAddress" | "unbindAddress" | "setNetworkEgress"> {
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
  };
}
