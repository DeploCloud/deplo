import { notFound } from "next/navigation";

import { getAppBySlug } from "@/lib/data/apps/listing";
import { hasAppCapability } from "@/lib/data/node-access";
import { listAppCronJobs } from "@/lib/data/crons/listing";
import { CronJobsList } from "@/components/crons/cron-jobs-list";
import { EmptyState } from "@/components/shared/empty-state";
import { AppCronLockedArt } from "@/components/art/access";

export const metadata = { title: "Cron jobs" };

export default async function AppCronJobsPage(
  props: PageProps<"/[team]/apps/[slug]/cron-jobs">,
) {
  const { slug } = await props.params;
  const app = await getAppBySlug(slug);
  if (!app) notFound();

  const canManage = await hasAppCapability(app.id, "manage_crons");
  if (!canManage) {
    return (
      <EmptyState
        graphic={<AppCronLockedArt />}
        title="You cannot manage cron jobs"
        docs="roles.floorCeiling"
        description={`Ask an admin for the "Manage cron jobs" permission on this app.`}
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
