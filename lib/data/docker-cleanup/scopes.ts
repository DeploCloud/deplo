import "server-only";

import { CleanupScope } from "../../agent/gen/index.deplo.agent.v1";

export const CLEANUP_SCOPES = [
  "build_cache",
  "dangling_images",
  "orphan_volumes",
  "unused_app_images",
  "unused_pulled_images",
  "leftover_app_files",
  "leftover_networks",
] as const;

export type CleanupScopeId = (typeof CLEANUP_SCOPES)[number];
export type CleanupTrigger = "manual" | "scheduled";
export type CleanupRunStatus = "running" | "success" | "failed";

export const SCOPE_TO_WIRE: Record<CleanupScopeId, CleanupScope> = {
  build_cache: CleanupScope.CLEANUP_SCOPE_BUILD_CACHE,
  dangling_images: CleanupScope.CLEANUP_SCOPE_DANGLING_IMAGES,
  orphan_volumes: CleanupScope.CLEANUP_SCOPE_ORPHAN_VOLUMES,
  unused_app_images: CleanupScope.CLEANUP_SCOPE_UNUSED_APP_IMAGES,
  unused_pulled_images: CleanupScope.CLEANUP_SCOPE_UNUSED_PULLED_IMAGES,
  leftover_app_files: CleanupScope.CLEANUP_SCOPE_LEFTOVER_APP_FILES,
  leftover_networks: CleanupScope.CLEANUP_SCOPE_LEFTOVER_NETWORKS,
};

// The agent skips these without a live list to compare against, so an instance with nothing live does not ask.
export function scopesWithInventory(
  scopes: readonly CleanupScopeId[],
  liveSlugs: readonly string[],
  liveNetworks: readonly string[],
): CleanupScopeId[] {
  return scopes.filter((s) =>
    s === "leftover_app_files"
      ? liveSlugs.length > 0
      : s === "leftover_networks"
        ? liveSlugs.length + liveNetworks.length > 0
        : true,
  );
}

export const DEPLOY_SWEEP_SCOPES: CleanupScope[] = [
  CleanupScope.CLEANUP_SCOPE_BUILD_CACHE,
  CleanupScope.CLEANUP_SCOPE_UNUSED_APP_IMAGES,
];
