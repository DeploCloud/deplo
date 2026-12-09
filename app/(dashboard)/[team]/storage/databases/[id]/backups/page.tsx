import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getDatabase } from "@/lib/data/databases/rows";
import { hasCapability } from "@/lib/membership";
import { listBackupRuns } from "@/lib/data/backups/run-listing";
import { listBackups } from "@/lib/data/backups/schedules";
import { ensureDefaultDestination } from "@/lib/data/destinations/create";
import { listDestinationOptions } from "@/lib/data/destinations/listing";
import { EmptyState } from "@/components/shared/empty-state";
import { BackupsPanel } from "@/components/storage/backups-panel/backups-panel";
import { DbBackupsLockedArt } from "@/components/art/access";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav.label");
  return { title: t("backups") };
}

export default async function DatabaseBackupsPage(
  props: PageProps<"/[team]/storage/databases/[id]/backups">,
) {
  const { id } = await props.params;
  const db = await getDatabase(id);
  if (!db) notFound();

  if (!(await hasCapability("manage_backups"))) {
    const t = await getTranslations("backups.page");
    const tp = await getTranslations("permissions.caps");
    return (
      <EmptyState
        graphic={<DbBackupsLockedArt />}
        title={t("lockedTitle")}
        docs="roles.floorCeiling"
        description={t("databaseLocked", {
          permission: tp("manage_backups.label"),
        })}
      />
    );
  }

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
    listBackupRuns({ databaseId: db.id }),
    listDestinationOptions(),
    hasCapability("restore_backups"),
    hasCapability("delete_backups"),
    hasCapability("manage_backup_destinations"),
  ]);
  const schedules = allBackups.filter(
    (b) => b.targetKind === "database" && b.databaseId === db.id,
  );

  return (
    <BackupsPanel
      target={{
        kind: "database",
        id: db.id,
        name: db.name,
        serverId: db.serverId ?? null,
      }}
      schedules={schedules}
      runs={runs}
      destinations={destinations}
      canManage
      canRestore={canRestore}
      canDelete={canDelete}
      canTestDestinations={canTestDestinations}
    />
  );
}
