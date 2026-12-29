import type { DeploymentStatus } from "../types/deployment";

const TERMINAL: ReadonlySet<DeploymentStatus> = new Set<DeploymentStatus>([
  "ready",
  "error",
  "canceled",
]);

export function isDeploymentLive(status: DeploymentStatus): boolean {
  return !TERMINAL.has(status);
}

// Queued because GitHub held it up, until the queue starts it again.
export type DeployWait = { until: string; reason: string | null };

export const waitOf = (d: {
  waitUntil?: string | null;
  waitReason?: string | null;
}): DeployWait | null =>
  d.waitUntil ? { until: d.waitUntil, reason: d.waitReason ?? null } : null;
