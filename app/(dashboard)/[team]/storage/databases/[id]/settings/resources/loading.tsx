import { Cpu } from "lucide-react";
import { useTranslations } from "next-intl";
import { SettingsSection } from "@/components/apps/settings/settings-shared";
import { SettingsLoading } from "@/components/apps/settings/settings-loading";
import { ResourceLimitsForm } from "@/components/apps/settings/resource-limits-form/resource-limits-form";

export default function Loading() {
  const t = useTranslations("databases.pages");
  const tn = useTranslations("shell.nav.label");
  const ts = useTranslations("appSettings.skeleton");
  return (
    <SettingsLoading className="space-y-4">
      <SettingsSection
        icon={Cpu}
        title={tn("resources")}
        docs="resources.overview"
        info={t("resourcesInfo")}
      />
      <ResourceLimitsForm
        kind="database"
        id=""
        resources={null}
        host={{ name: ts("serverName"), memoryMb: 8192, cpuCores: 4 }}
        usage={null}
        canProtectFromOom={false}
      />
    </SettingsLoading>
  );
}
