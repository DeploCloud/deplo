import { status as GrpcStatus } from "@grpc/grpc-js";

import {
  ContractVersion,
  type HelloResponse,
} from "../agent/gen/index.deplo.agent.v1";
import { LINK_OFFLINE_MESSAGE } from "../agent-reachability";
import {
  AgentNeedsReinstallError,
  AgentOfflineError,
  AgentUnreachableError,
} from "./agent-client/errors";
import type { ServerStatus } from "../types/server";
import { DEFAULT_LOCALE, type Locale } from "../i18n/locales";
import { translateError, UserError, type ErrorKey } from "../i18n/user-error";
import { messageOf } from "../utils";

export interface ServerHealth {
  status: ServerStatus;
  message: string | null;
}

// A closed set because status_message is persisted: a raw transport error is not safe to store.
export const HEALTH_MESSAGES = {
  untrusted:
    "The agent's certificate is not the one Deplo trusts for this server. Get a new install command and run it on the server to set it up again.",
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
export function serverErrorText(
  e: unknown,
  locale: Locale = DEFAULT_LOCALE,
): string {
  const known = unreachableMessage(e, locale);
  if (known) return known;
  if (e instanceof UserError) return translateError(locale, e.key, e.params);
  const code = (e as { code?: unknown } | null)?.code;
  if (code === GrpcStatus.UNAVAILABLE)
    return translateError(locale, "servers.health.offline");
  if (code === GrpcStatus.DEADLINE_EXCEEDED)
    return translateError(locale, "servers.health.timedOut");
  const text = messageOf(e);
  return text.replace(/^\d+ [A-Z_]+: /, "");
}

// English unless a reader's locale is given: errorCode() and the records read it.
export function unreachableMessage(
  err: unknown,
  locale: Locale = DEFAULT_LOCALE,
): string | null {
  if (!(err instanceof AgentUnreachableError)) return null;
  const key = unreachableKey(err);
  return key ? translateError(locale, key) : err.message;
}

function unreachableKey(err: AgentUnreachableError): ErrorKey | null {
  if (err.trust) return "servers.health.untrusted";
  if (isCertValidityError(err)) return "servers.health.certExpired";
  if (err.code === GrpcStatus.DEADLINE_EXCEEDED)
    return "servers.health.timedOut";
  if (err instanceof AgentOfflineError || typeof err.code === "number")
    return "servers.health.offline";
  if (err instanceof AgentNeedsReinstallError) return "servers.agent.reinstall";
  return null;
}
