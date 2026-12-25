"use client";

import { ProductionDeploymentCardSkeleton } from "@/components/apps/production-deployment-card";
import { RecentDeploymentsSkeleton } from "@/components/apps/recent-deployments";

export function AppOverviewSkeleton() {
  return (
    <div aria-busy className="space-y-6">
      <ProductionDeploymentCardSkeleton />
      <RecentDeploymentsSkeleton />
    </div>
  );
}
