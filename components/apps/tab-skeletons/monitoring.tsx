"use client";

import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Bone } from "@/components/ui/skeleton";
import { SettingsShortcut } from "@/components/shared/settings-shortcut";
import { AppMonitoringHeader } from "@/components/apps/app-tab-headers";
import { HostChip } from "@/components/monitoring/host-chip";
import { ContainerMonitoringSkeleton } from "@/components/monitoring/container-monitoring-skeleton";

export function MonitoringSkeleton() {
  const t = useTranslations("app.shortcuts");
  const slug = useParams<{ slug: string }>().slug;
  return (
    <div aria-busy className="space-y-5">
      <AppMonitoringHeader
        actions={
          <div className="flex items-center gap-2">
            <Bone box>
              <HostChip serverId="" serverName="my-server" canManage />
            </Bone>
            <SettingsShortcut
              href={`/apps/${slug}/settings/resources`}
              label={t("resources")}
            />
          </div>
        }
      />
      <ContainerMonitoringSkeleton />
    </div>
  );
}
