import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { getAppBySlug } from "@/lib/data/apps/listing";
import { hasAppCapability } from "@/lib/data/node-access";
import { hasCapability } from "@/lib/membership";
import { listBackupRuns } from "@/lib/data/backups/run-listing";
import { listBackups } from "@/lib/data/backups/schedules";
import { ensureDefaultDestination } from "@/lib/data/destinations/create";
import { listDestinationOptions } from "@/lib/data/destinations/listing";
import { BackupsPanel } from "@/components/storage/backups-panel/backups-panel";
import { EmptyState } from "@/components/shared/empty-state";
import { AppBackupsLockedArt } from "@/components/art/access";
import { localizeErrorText } from "@/lib/i18n/error-match";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav.label");
  return { title: t("backups") };
}

export default async function AppBackupsPage(
  props: PageProps<"/[team]/apps/[slug]/backups">,
) {
  const { slug } = await props.params;
  const project = await getAppBySlug(slug);
  if (!project) notFound();

  if (!(await hasAppCapability(project.id, "manage_backups"))) {
    const t = await getTranslations("backups.page");
    const tp = await getTranslations("permissions.caps");
    return (
      <EmptyState
        graphic={<AppBackupsLockedArt />}
        title={t("lockedTitle")}
        docs="roles.floorCeiling"
        description={t("appLocked", {
          permission: tp("manage_backups.label"),
        })}
      />
    );
  }

  const locale = await getLocale();
  await ensureDefaultDestination();
  const [
    allBackups,
    runs,
    destinations,
    canRestore,
    canDelete,
    canTestDestinations,
  ] = await Promise.all([
    listBackups(),
    listBackupRuns({ appId: project.id }),
    listDestinationOptions(),
    hasAppCapability(project.id, "restore_backups"),
    hasAppCapability(project.id, "delete_backups"),
    hasCapability("manage_backup_destinations"),
  ]);

  const schedules = allBackups.filter(
    (b) => b.targetKind === "app" && b.appId === project.id,
  );

  return (
    <BackupsPanel
      target={{
        kind: "app",
        id: project.id,
        name: project.name,
        serverId: project.serverId ?? null,
      }}
      schedules={schedules}
      runs={runs.map((r) => ({
        ...r,
        error: r.error && localizeErrorText(locale, r.error),
      }))}
      destinations={destinations}
      canManage
      canRestore={canRestore}
      canDelete={canDelete}
      canTestDestinations={canTestDestinations}
    />
  );
}
