import { Settings } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Bone } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { ContainerMonitoringSkeleton } from "@/components/monitoring/container-monitoring-skeleton";
import { HostChip } from "@/components/monitoring/host-chip";

export default function Loading() {
  const t = useTranslations("databases.pages");
  const tn = useTranslations("shell.nav.label");
  const ts = useTranslations("app.shortcuts");
  return (
    <div className="space-y-5" aria-busy>
      <PageHeader
        level="section"
        docs="monitoring.overview"
        title={tn("monitoring")}
        description={t("monitoringDescription")}
        actions={
          <div className="flex items-center gap-2">
            <Bone box>
              <HostChip serverId="" serverName="eu-main-01" canManage />
            </Bone>
            <Button
              variant="ghost"
              size="icon-sm"
              disabled
              aria-label={ts("resources")}
            >
              <Settings className="size-4" />
            </Button>
          </div>
        }
      />
      <ContainerMonitoringSkeleton />
    </div>
  );
}
