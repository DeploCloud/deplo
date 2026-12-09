import { Cpu } from "lucide-react";
import { useTranslations } from "next-intl";
import { SettingsSection } from "@/components/apps/settings/settings-shared";
import { SettingsLoading } from "@/components/apps/settings/settings-loading";
import { ResourceLimitsForm } from "@/components/apps/settings/resource-limits-form/resource-limits-form";
import { CapabilityFieldset } from "@/components/apps/app-capabilities";

export default function Loading() {
  const t = useTranslations("shell.nav.label");
  const ts = useTranslations("appSettings");
  return (
    <SettingsLoading className="space-y-4">
      <SettingsSection
        icon={Cpu}
        title={t("resources")}
        docs="resources.overview"
        info={ts("sections.resourcesInfo")}
      />
      <CapabilityFieldset cap="configure_apps">
        <ResourceLimitsForm
          kind="app"
          id=""
          resources={null}
          host={{
            name: ts("skeleton.serverName"),
            memoryMb: 8192,
            cpuCores: 4,
          }}
          usage={null}
          canProtectFromOom={false}
        />
      </CapabilityFieldset>
    </SettingsLoading>
  );
}
