import { Suspense } from "react";
import { useTranslations } from "next-intl";
import { PageHeader } from "@/components/shared/page-header";
import {
  SaveMetricsMenu,
  SaveMetricsMenuSkeleton,
} from "@/components/monitoring/save-metrics-menu";
import { getMonitoringSettings } from "@/lib/data/monitoring-settings";
import { hasCapability, isInstanceAdmin } from "@/lib/membership";

// Sync on purpose: an awaiting layout sits outside its own loading.tsx.
export default function MonitoringLayout(
  props: LayoutProps<"/[team]/monitoring">,
) {
  const t = useTranslations("monitoring.page");
  return (
    <div className="space-y-6">
      <PageHeader
        docs="monitoring.overview"
        title={t("title")}
        description={t("description")}
        actions={
          <Suspense fallback={<SaveMetricsMenuSkeleton />}>
            <SaveMetrics />
          </Suspense>
        }
      />
      {props.children}
    </div>
  );
}

async function SaveMetrics() {
  if (!(await isInstanceAdmin())) return null;
  const [settings, canManage] = await Promise.all([
    getMonitoringSettings(),
    hasCapability("manage_monitoring"),
  ]);
  return (
    <SaveMetricsMenu
      initialSaveMetrics={settings.saveMetrics}
      canManage={canManage}
    />
  );
}
