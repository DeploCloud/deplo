import "server-only";

import { RESTORE_RUN_MAX_MS } from "../../infra/agent-client/deadlines";
import { preloadSummaries, type SummaryPreload } from "../app-graph-load";
import { usesComposeStack } from "../../utils";
import type { App, AppStatus } from "../../types/app";
import type { Deployment } from "../../types/deployment";
import type { Capability } from "../../types/identity";

const LIFECYCLE_STALE_MS = 90_000;

const RESTORING_STALE_MS = RESTORE_RUN_MAX_MS;

export interface AppSummary extends App {
  latestDeployment: Deployment | null;
  domainCount: number;
  // A list leaves the compose file out, and the card still names the kind.
  composeStack: boolean;
  // Kept updated from the App Store: no page shows or sends its compose file.
  storeManaged: boolean;

  capabilities?: Capability[];
  // DEP-279: the App or its team is suspended, so the card offers no action.
  readOnly?: boolean;
  // What the card's shield counts (ADR-0038); absent when there is nothing to apply.
  securityUpdates?: { count: number; exploited: number };
}

export function reconcileStatus(
  status: AppStatus,
  updatedAt: string,
  now: number = Date.now(),
): AppStatus {
  const age = now - new Date(updatedAt).getTime();
  if (status === "stopping")
    return age > LIFECYCLE_STALE_MS ? "idle" : "stopping";
  // Past the cap the runtime check says whether it really came up.
  if (status === "starting")
    return age > LIFECYCLE_STALE_MS ? "active" : "starting";
  if (status === "restoring")
    return age > RESTORING_STALE_MS ? "error" : "restoring";
  return status;
}

export function summarize(p: App, pre: SummaryPreload): AppSummary {
  const status = reconcileStatus(p.status, p.updatedAt);
  return {
    ...p,
    status,
    logo: p.logo ?? null,
    folderId: p.folderId ?? null,
    latestDeployment: p.latestDeploymentId
      ? (pre.latestDeployments.get(p.latestDeploymentId) ?? null)
      : null,
    domainCount: pre.domainCounts.get(p.id) ?? 0,
    composeStack: usesComposeStack(p),
    storeManaged: pre.storeManaged.has(p.id),
  };
}

export async function summarizeOne(p: App): Promise<AppSummary> {
  const pre = await preloadSummaries([p]);
  return summarize(p, pre);
}
