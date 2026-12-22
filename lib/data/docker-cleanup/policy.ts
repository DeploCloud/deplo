import { CLEANUP_SCOPES, type CleanupScopeId } from "./scopes";

export interface CleanupPolicy {
  schedule: string;
  minAgeHours: number;
  keepImagesPerApp: number;
  /** Rollbacks an app keeps at most while its server's disk is almost full. */
  fullDiskRollbacks: number;
  scopes: readonly CleanupScopeId[];
}

// Not configurable: every server, every scope, nightly.
export const CLEANUP_POLICY: CleanupPolicy = {
  schedule: "0 4 * * *",
  minAgeHours: 24,
  keepImagesPerApp: 1,
  fullDiskRollbacks: 1,
  scopes: CLEANUP_SCOPES,
};

export function clampInt(
  n: number,
  min: number,
  max: number,
  fallback: number,
): number {
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}
