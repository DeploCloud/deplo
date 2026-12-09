import { Network } from "lucide-react";
import { useTranslations } from "next-intl";
import { SettingsSection } from "@/components/apps/settings/settings-shared";
import { SettingsLoading } from "@/components/apps/settings/settings-loading";
import { DatabaseConnectionSettings } from "@/components/storage/database-connection-settings";
import { PLACEHOLDER_DB } from "../placeholder-db";

export default function Loading() {
  const t = useTranslations("databases.pages");
  const tn = useTranslations("shell.nav.label");
  return (
    <SettingsLoading className="space-y-4">
      <SettingsSection
        icon={Network}
        title={tn("connection")}
        docs="databases.connect"
        info={t("connectionInfo")}
      />
      <DatabaseConnectionSettings
        db={PLACEHOLDER_DB}
        canExposePorts
        canConfigure
      />
    </SettingsLoading>
  );
}
