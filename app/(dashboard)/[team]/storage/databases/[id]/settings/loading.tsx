import { Settings2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { SettingsSection } from "@/components/apps/settings/settings-shared";
import { SettingsLoading } from "@/components/apps/settings/settings-loading";
import { DatabaseGeneralSettings } from "@/components/storage/database-general-settings";
import { DatabaseServerCard } from "@/components/shared/server-move-card";
import { PLACEHOLDER_DB } from "./placeholder-db";

export default function Loading() {
  const tn = useTranslations("shell.nav.label");
  const ts = useTranslations("appSettings.skeleton");
  const servers = [
    { id: "a", name: ts("serverName"), isDeploHost: false },
    { id: "b", name: ts("otherServer"), isDeploHost: false },
  ];
  return (
    <SettingsLoading className="space-y-4">
      <SettingsSection
        icon={Settings2}
        title={tn("general")}
        docs="databases.settings"
      />
      <DatabaseGeneralSettings db={PLACEHOLDER_DB} />
      <DatabaseServerCard
        db={PLACEHOLDER_DB}
        servers={servers}
        disabled={false}
      />
    </SettingsLoading>
  );
}
