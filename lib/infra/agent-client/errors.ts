import "server-only";

import { status as GrpcStatus, type ServiceError } from "@grpc/grpc-js";

import { AGENT_REINSTALL_MESSAGE } from "../../agent-reachability";
import { UserError } from "../../i18n/user-error";
import { AGENT_TOO_OLD_MESSAGE, agentUsable } from "../../version";
import { LINK_WAIT_MS } from "../agent-link/protocol";

export { AGENT_REINSTALL_MESSAGE, AGENT_TOO_OLD_MESSAGE };

export class AgentUnreachableError extends Error {
  constructor(
    message: string,
    readonly code?: number,
    readonly trust?: boolean,
  ) {
    super(message);
  }
}

/** A server that links, whose link stayed away past the wait (ADR-0040). */
export class AgentOfflineError extends AgentUnreachableError {
  constructor(readonly serverId: string) {
    super(
      `server ${serverId} is offline: its agent has not connected for ${LINK_WAIT_MS / 1000} s`,
    );
  }
}

/** A server that cannot link, too old to or left behind on a version Deplo never read (ADR-0041): only a reinstall helps. */
export class AgentNeedsReinstallError extends AgentUnreachableError {
  constructor() {
    super(AGENT_REINSTALL_MESSAGE);
  }
}

// A server agent too old for what was asked: updating it is the fix.
export class AgentOutdatedError extends UserError {}

export class AgentNetworkUnsupportedError extends AgentOutdatedError {}

// An agent below the panel's agentMin: unusable until it updates (ADR-0037).
export class AgentTooOldError extends AgentOutdatedError {
  constructor(readonly agentVersion: string) {
    super("servers.agent.tooOld");
  }
}

export function assertAgentUsable(agentVersion: string): void {
  if (!agentUsable(agentVersion)) throw new AgentTooOldError(agentVersion);
}

export class AgentUpdateUnsupportedError extends AgentOutdatedError {}

// Raised before any agent is reached, so a GitHub outage never counts against a server.
export class AgentReleaseUnavailableError extends UserError {
  constructor() {
    super("servers.agent.releaseUnavailable");
  }
}

export class AgentUninstallUnsupportedError extends AgentOutdatedError {}

export class AgentBackupUnsupportedError extends AgentOutdatedError {}

export class AgentBackupStoreUnsupportedError extends AgentOutdatedError {}

export class AgentMetricsStreamUnsupportedError extends AgentOutdatedError {}

export class AgentCheckPortUnsupportedError extends AgentOutdatedError {}

export class AgentVolumeCopyUnsupportedError extends AgentOutdatedError {}

export class AgentCleanupUnsupportedError extends AgentOutdatedError {}

export class AgentCronUnsupportedError extends AgentOutdatedError {}

export class AgentHostOpsUnsupportedError extends AgentOutdatedError {}

export class AgentControlPlaneUpdateUnsupportedError extends AgentOutdatedError {}

const TRANSPORT_DOWN_CODES = new Set<number>([
  GrpcStatus.UNAVAILABLE,
  GrpcStatus.DEADLINE_EXCEEDED,
  GrpcStatus.UNAUTHENTICATED,
]);

export function toAgentError(err: unknown): Error {
  if (err instanceof AgentUnreachableError) return err;
  const code = (err as Partial<ServiceError> | null)?.code;
  if (typeof code === "number" && TRANSPORT_DOWN_CODES.has(code)) {
    const msg = err instanceof Error ? err.message : String(err);
    return new AgentUnreachableError(msg, code);
  }
  return err instanceof Error ? err : new Error(String(err));
}

export type LogsFailure = "unreachable" | "not-found" | "denied" | "failed";

export function logsFailureReason(err: unknown): LogsFailure {
  if (toAgentError(err) instanceof AgentUnreachableError) return "unreachable";
  const code = (err as Partial<ServiceError> | null)?.code;
  if (code === GrpcStatus.NOT_FOUND) return "not-found";
  if (code === GrpcStatus.PERMISSION_DENIED) return "denied";
  return "failed";
}

export function mapCheckPortUnsupported(e: unknown): Error {
  if (e instanceof AgentCheckPortUnsupportedError) return e;
  if ((e as Partial<ServiceError> | null)?.code === GrpcStatus.UNIMPLEMENTED) {
    return new AgentCheckPortUnsupportedError("servers.agent.old.checkPort");
  }
  return e instanceof Error ? e : new Error(String(e));
}

export function mapVolumeCopyUnsupported(
  e: unknown,
  which: "source" | "destination",
): Error {
  if (e instanceof AgentVolumeCopyUnsupportedError) return e;
  if ((e as Partial<ServiceError> | null)?.code === GrpcStatus.UNIMPLEMENTED) {
    return new AgentVolumeCopyUnsupportedError("servers.agent.old.volumeCopy", {
      which,
    });
  }
  return e instanceof Error ? e : new Error(String(e));
}

export function mapCleanupUnsupported(e: unknown): Error {
  if (e instanceof AgentCleanupUnsupportedError) return e;
  if ((e as Partial<ServiceError> | null)?.code === GrpcStatus.UNIMPLEMENTED) {
    return new AgentCleanupUnsupportedError("servers.agent.old.cleanup");
  }
  return e instanceof Error ? e : new Error(String(e));
}

export function mapCronUnsupported(e: unknown): Error {
  if (e instanceof AgentCronUnsupportedError) return e;
  if ((e as Partial<ServiceError> | null)?.code === GrpcStatus.UNIMPLEMENTED) {
    return new AgentCronUnsupportedError("servers.agent.old.cron");
  }
  return e instanceof Error ? e : new Error(String(e));
}

export function mapBackupUnsupported(e: unknown): Error {
  if (e instanceof AgentBackupUnsupportedError) return e;
  if (e instanceof AgentBackupStoreUnsupportedError) return e;
  if ((e as Partial<ServiceError> | null)?.code === GrpcStatus.UNIMPLEMENTED) {
    return new AgentBackupUnsupportedError("servers.agent.old.backups");
  }
  return e instanceof Error ? e : new Error(String(e));
}

export function mapHostOpsUnsupported(e: unknown): Error {
  if (e instanceof AgentHostOpsUnsupportedError) return e;
  if ((e as Partial<ServiceError> | null)?.code === GrpcStatus.UNIMPLEMENTED) {
    return new AgentHostOpsUnsupportedError("servers.agent.old.hostOps");
  }
  return e instanceof Error ? e : new Error(String(e));
}
