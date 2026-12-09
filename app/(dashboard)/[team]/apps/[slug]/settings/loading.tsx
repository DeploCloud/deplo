import { Settings2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { SettingsSection } from "@/components/apps/settings/settings-shared";
import { SettingsLoading } from "@/components/apps/settings/settings-loading";
import { GeneralSettingsForm } from "@/components/apps/settings/general-settings-form";
import { CapabilityFieldset } from "@/components/apps/app-capabilities";
import { AppServerCard } from "@/components/shared/server-move-card";

export default function Loading() {
  const t = useTranslations("shell.nav.label");
  const ts = useTranslations("appSettings.skeleton");
  const servers = [
    { id: "a", name: ts("serverName"), isDeploHost: false },
    { id: "b", name: ts("otherServer"), isDeploHost: false },
  ];
  return (
    <SettingsLoading className="space-y-4">
      <SettingsSection
        icon={Settings2}
        title={t("general")}
        docs="build.settings"
      />
      <CapabilityFieldset cap="configure_apps">
        <GeneralSettingsForm appId="" name="" logo="loading" detectable />
        <AppServerCard
          appId=""
          name=""
          serverId="a"
          servers={servers}
          neighbours={[]}
        />
      </CapabilityFieldset>
    </SettingsLoading>
  );
}
