import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { getDatabase } from "@/lib/data/databases/rows";
import { hasCapability } from "@/lib/membership";
import { listDatabaseCronJobs } from "@/lib/data/crons/listing";
import { EmptyState } from "@/components/shared/empty-state";
import { CronJobsList } from "@/components/crons/cron-jobs-list";
import { DbCronLockedArt } from "@/components/art/access";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav.label");
  return { title: t("cronJobs") };
}

export default async function DatabaseCronJobsPage(
  props: PageProps<"/[team]/storage/databases/[id]/cron-jobs">,
) {
  const { id } = await props.params;
  const db = await getDatabase(id);
  if (!db) notFound();

  const [canCron, canConsole] = await Promise.all([
    hasCapability("manage_crons"),
    hasCapability("open_database_console"),
  ]);
  if (!canCron || !canConsole) {
    const t = await getTranslations("databases.pages.cronJobs");
    const tp = await getTranslations("permissions.caps");
    return (
      <EmptyState
        graphic={<DbCronLockedArt />}
        title={t("lockedTitle")}
        docs="roles.floorCeiling"
        description={t("lockedDescription", {
          cron: tp("manage_crons.label"),
          console: tp("open_database_console.label"),
        })}
      />
    );
  }

  const view = await listDatabaseCronJobs(db.id);
  return (
    <CronJobsList
      targetKind="database"
      targetId={db.id}
      enabled={view.enabled}
      jobs={view.jobs}
      services={view.services}
      primaryService={view.primaryService}
      canManage
      settingsHref={`/storage/databases/${db.id}/settings/advanced#cron-jobs`}
    />
  );
}
