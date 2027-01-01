import "server-only";

import type { AgentConnection } from "../../infra/agent-client/connection";
import {
  AgentCronUnsupportedError,
  AgentUnreachableError,
} from "../../infra/agent-client/errors";
import { connectCronAgent } from "../../infra/agent-client/preflight";
import { userError } from "../../i18n/user-error";

let connector: (serverId: string) => Promise<AgentConnection> =
  connectCronAgent;

export function connectFn(serverId: string): Promise<AgentConnection> {
  return connector(serverId);
}

export function __setCronConnector(
  fn: (serverId: string) => Promise<AgentConnection>,
): void {
  connector = fn;
}

export function __resetCronConnector(): void {
  connector = connectCronAgent;
}

export function agentMessage(e: unknown): string {
  if (e instanceof AgentCronUnsupportedError) return e.message;
  if (e instanceof AgentUnreachableError)
    return userError("crons.run.unreachable", { error: e.message }).message;
  return e instanceof Error ? e.message : String(e);
}
