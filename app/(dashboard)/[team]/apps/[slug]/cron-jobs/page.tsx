import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { getAppBySlug } from "@/lib/data/apps/listing";
import { hasAppCapability } from "@/lib/data/node-access";
import { listAppCronJobs } from "@/lib/data/crons/listing";
import { CronJobsList } from "@/components/crons/cron-jobs-list";
import { EmptyState } from "@/components/shared/empty-state";
import { AppCronLockedArt } from "@/components/art/access";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav.label");
  return { title: t("cronJobs") };
}

export default async function AppCronJobsPage(
  props: PageProps<"/[team]/apps/[slug]/cron-jobs">,
) {
  const { slug } = await props.params;
  const app = await getAppBySlug(slug);
  if (!app) notFound();

  const canManage = await hasAppCapability(app.id, "manage_crons");
  if (!canManage) {
    const t = await getTranslations("crons.page");
    const tp = await getTranslations("permissions.caps");
    return (
      <EmptyState
        graphic={<AppCronLockedArt />}
        title={t("lockedTitle")}
        docs="roles.floorCeiling"
        description={t("lockedDescription", {
          permission: tp("manage_crons.label"),
        })}
      />
    );
  }

  const view = await listAppCronJobs(app.id);
  return (
    <CronJobsList
      targetKind="app"
      targetId={app.id}
      enabled={view.enabled}
      jobs={view.jobs}
      services={view.services}
      primaryService={view.primaryService}
      canManage
      settingsHref={`/apps/${slug}/settings/advanced#cron-jobs`}
    />
  );
}
