import { CLEANUP_SCOPES, type CleanupScopeId } from "./scopes";

export interface CleanupPolicy {
  schedule: string;
  minAgeHours: number;
  keepImagesPerApp: number;
  scopes: readonly CleanupScopeId[];
}

// Not configurable: every server, every scope, nightly. The docker_cleanup_policy* tables are unread.
export const CLEANUP_POLICY: CleanupPolicy = {
  schedule: "0 4 * * *",
  minAgeHours: 24,
  keepImagesPerApp: 1,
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
