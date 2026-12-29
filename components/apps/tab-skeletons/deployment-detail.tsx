"use client";

import { useParams } from "next/navigation";
import {
  BackToDeployments,
  DeploymentDetailsCardSkeleton,
} from "@/components/apps/deployment-details";
import { DeploymentShortcuts } from "@/components/apps/deployment-shortcuts";
import { DeploymentSectionsSkeleton } from "@/components/apps/deployment-sections";

export function DeploymentDetailSkeleton() {
  const slug = useParams<{ slug: string }>().slug;
  return (
    <div aria-busy className="space-y-4">
      <BackToDeployments slug={slug} />
      <DeploymentDetailsCardSkeleton />
      <DeploymentSectionsSkeleton />
      <DeploymentShortcuts
        slug={slug}
        show={{
          logs: true,
          monitoring: true,
          console: true,
          environment: true,
        }}
      />
    </div>
  );
}
