import { status as GrpcStatus } from "@grpc/grpc-js";

import { ContractVersion, type HelloResponse } from "../agent/gen/agent";
import { LINK_OFFLINE_MESSAGE } from "../agent-reachability";
import {
  AgentOfflineError,
  AgentUnreachableError,
} from "./agent-client/errors";
import type { ServerStatus } from "../types/server";

export interface ServerHealth {
  status: ServerStatus;
  message: string | null;
}

// A closed set because status_message is persisted: a raw transport error is not safe to store.
export const HEALTH_MESSAGES = {
  untrusted:
    "The agent's certificate is not the one we trust for this server. Reissue the install command to re-provision it.",
  certExpired:
    "The agent's certificate has expired (or is not yet valid). The host is up - re-run the install command on this server to re-provision the certificate.",
  contract:
    "This server runs a version Deplo cannot talk to. Deplo updates it on its own.",
  agentError:
    "The server answered with an error. Check again; if it keeps failing, check the server's status under Servers.",
  dockerDown:
    "The agent is up but Docker is unreachable - deploys to this server will fail.",
  // Every server that does not answer, however Deplo reaches it.
  offline: LINK_OFFLINE_MESSAGE,
} as const;

const CERT_VALIDITY_RE =
  /CERT_HAS_EXPIRED|CERT_NOT_YET_VALID|certificate has expired|certificate is not yet valid/i;

function isCertValidityError(err: AgentUnreachableError): boolean {
  const code = (err as { code?: unknown }).code;
  if (typeof code === "string" && CERT_VALIDITY_RE.test(code)) return true;
  return CERT_VALIDITY_RE.test(err.message);
}

export function classifyServerHealth(
  hello: HelloResponse | null,
  err: unknown,
  opts: { storageOnly?: boolean } = {},
): ServerHealth {
  if (err instanceof AgentUnreachableError) {
    if (err.trust)
      return { status: "error", message: HEALTH_MESSAGES.untrusted };
    if (isCertValidityError(err))
      return { status: "error", message: HEALTH_MESSAGES.certExpired };
    return { status: "offline", message: HEALTH_MESSAGES.offline };
  }
  if (err) return { status: "error", message: HEALTH_MESSAGES.agentError };
  if (!hello) return { status: "error", message: HEALTH_MESSAGES.agentError };
  if (hello.contractVersion !== ContractVersion.CONTRACT_VERSION_V1)
    return { status: "error", message: HEALTH_MESSAGES.contract };
  if (!hello.dockerAvailable && !opts.storageOnly)
    return { status: "warning", message: HEALTH_MESSAGES.dockerDown };
  return { status: "online", message: null };
}

// What a person reads when a call to a server fails: the reason, never gRPC's "14 UNAVAILABLE:" frame.
export function serverErrorText(e: unknown): string {
  const known = unreachableMessage(e);
  if (known) return known;
  const code = (e as { code?: unknown } | null)?.code;
  if (code === GrpcStatus.UNAVAILABLE)
    return `This server is offline. ${HEALTH_MESSAGES.offline}`;
  if (code === GrpcStatus.DEADLINE_EXCEEDED)
    return "This server did not answer in time - it may be overloaded, or unreachable.";
  const text = e instanceof Error ? e.message : String(e);
  return text.replace(/^\d+ [A-Z_]+: /, "");
}

export function unreachableMessage(err: unknown): string | null {
  if (!(err instanceof AgentUnreachableError)) return null;
  if (err.trust) return HEALTH_MESSAGES.untrusted;
  if (isCertValidityError(err)) return HEALTH_MESSAGES.certExpired;
  if (err.code === GrpcStatus.DEADLINE_EXCEEDED)
    return "This server did not answer in time - it may be overloaded, or unreachable.";
  if (err instanceof AgentOfflineError || typeof err.code === "number")
    return `This server is offline. ${HEALTH_MESSAGES.offline}`;
  return err.message;
}
