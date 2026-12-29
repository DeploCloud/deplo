"use client";

import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { SettingsShortcut } from "@/components/shared/settings-shortcut";
import { DeploymentsTableSkeleton } from "@/components/apps/deployments-table/deployments-table";
import { DeploymentHistoryHeader } from "@/components/apps/deployment-history-header";

export function DeploymentsSkeleton() {
  const t = useTranslations("app.shortcuts");
  const slug = useParams<{ slug: string }>().slug;
  return (
    <div aria-busy className="space-y-4">
      <DeploymentsTableSkeleton
        header={<DeploymentHistoryHeader />}
        actions={
          <SettingsShortcut
            href={`/apps/${slug}/settings/deployments`}
            label={t("deployments")}
          />
        }
        scopeAppId="loading"
      />
    </div>
  );
}
