import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import Link from "@/components/ui/link";
import { SlidersHorizontal, Sparkles, SquareTerminal } from "lucide-react";
import { getDatabase } from "@/lib/data/databases/rows";
import { hasCapability } from "@/lib/membership";
import { listDatabaseCronJobs } from "@/lib/data/crons/listing";
import {
  FeatureRow,
  RowsCard,
  SettingsSection,
} from "@/components/apps/settings/settings-shared";
import { CapabilityFieldset } from "@/components/apps/app-capabilities";
import { DatabaseImageSettings } from "@/components/storage/database-image-settings";
import { DatabaseConfigFiles } from "@/components/storage/database-config-files";
import { DB_DATA_DIRS } from "@/lib/deploy/database-compose";
import { DatabaseDanger } from "@/components/storage/database-danger";
import { CronSettingsForm } from "@/components/crons/cron-settings-form";
import { RestartLoopForm } from "@/components/apps/settings/restart-loop-form";
import { Button } from "@/components/ui/button";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav.label");
  return { title: t("advanced") };
}

export default async function DatabaseAdvancedSettingsPage(
  props: PageProps<"/[team]/storage/databases/[id]/settings/advanced">,
) {
  const { id } = await props.params;
  const db = await getDatabase(id);
  if (!db) notFound();
  const [canConsole, canCron] = await Promise.all([
    hasCapability("open_database_console"),
    hasCapability("manage_crons"),
  ]);
  const cron = canConsole && canCron ? await listDatabaseCronJobs(db.id) : null;
  const t = await getTranslations("databases.pages");
  const tn = await getTranslations("shell.nav.label");
  const ta = await getTranslations("appSettings");

  return (
    <section className="flex flex-col gap-6">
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
        {canConsole && (
          <FeatureRow
            icon={SquareTerminal}
            title={tn("console")}
            description={t.rich("consoleFeature", {
              mono: (c) => <span className="font-mono">{c}</span>,
            })}
            control={
              <Button asChild size="sm" variant="outline">
                <Link href={`/storage/databases/${id}/console`}>
                  {ta("console.open")}
                </Link>
              </Button>
            }
          />
        )}

        {cron && (
          <CronSettingsForm
            targetKind="database"
            targetId={db.id}
            enabled={cron.enabled}
            jobCount={cron.jobs.length}
          />
        )}

        <CapabilityFieldset cap="configure_databases">
          <RestartLoopForm
            targetKind="database"
            targetId={db.id}
            enabled={db.restartLoopGuard}
          />
        </CapabilityFieldset>
      </RowsCard>

      <CapabilityFieldset cap="configure_databases">
        <DatabaseImageSettings db={db} />
        <DatabaseConfigFiles db={db} dataDir={DB_DATA_DIRS[db.type]} />
      </CapabilityFieldset>
      <DatabaseDanger db={db} />
    </section>
  );
}
