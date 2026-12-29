import { SlidersHorizontal, Sparkles, SquareTerminal } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import { Button } from "@/components/ui/button";
import {
  FeatureRow,
  RowsCard,
  SettingsSection,
} from "@/components/apps/settings/settings-shared";
import { SettingsLoading } from "@/components/apps/settings/settings-loading";
import { CronSettingsForm } from "@/components/crons/cron-settings-form";
import { RestartLoopForm } from "@/components/apps/settings/restart-loop-form";
import { CapabilityFieldset } from "@/components/apps/app-capabilities";
import { DatabaseImageSettings } from "@/components/storage/database-image-settings";
import { DatabaseConfigFiles } from "@/components/storage/database-config-files";
import { DatabaseDanger } from "@/components/storage/database-danger";
import { DB_DATA_DIRS } from "@/lib/deploy/database-compose";
import { PLACEHOLDER_DB } from "../placeholder-db";

export default function Loading() {
  const t = useTranslations("databases.pages");
  const tn = useTranslations("shell.nav.label");
  const ta = useTranslations("appSettings");
  return (
    <SettingsLoading className="flex flex-col gap-6">
      <SettingsSection
        icon={SlidersHorizontal}
        title={tn("advanced")}
        docs="databases.settings"
        info={t("advancedInfo")}
      />
      <RowsCard
        icon={Sparkles}
        title={ta("sections.features")}
        info={ta("sections.featuresInfo")}
        docs="databases.settings"
      >
        <FeatureRow
          icon={SquareTerminal}
          title={tn("console")}
          description={t.rich("consoleFeature", {
            mono: (c) => <span className="font-mono">{c}</span>,
          })}
          control={
            <Button asChild size="sm" variant="outline">
              <Link href="/storage">{ta("console.open")}</Link>
            </Button>
          }
        />
        <CronSettingsForm
          targetKind="database"
          targetId=""
          enabled={false}
          jobCount={0}
        />
        <CapabilityFieldset cap="configure_databases">
          <RestartLoopForm targetKind="database" targetId="" enabled />
        </CapabilityFieldset>
      </RowsCard>
      <CapabilityFieldset cap="configure_databases">
        <DatabaseImageSettings db={PLACEHOLDER_DB} />
        <DatabaseConfigFiles
          db={PLACEHOLDER_DB}
          dataDir={DB_DATA_DIRS[PLACEHOLDER_DB.type]}
        />
      </CapabilityFieldset>
      <DatabaseDanger db={PLACEHOLDER_DB} />
    </SettingsLoading>
  );
}
