import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getDatabase } from "@/lib/data/databases/rows";
import { getDatabaseConsoleInfo } from "@/lib/data/databases/console";
import { hasCapability } from "@/lib/membership";
import { EmptyState } from "@/components/shared/empty-state";
import { DatabaseConsole } from "@/components/storage/database-console";
import { DbConsoleLockedArt } from "@/components/art/access";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav.label");
  return { title: t("console") };
}

export default async function DatabaseConsolePage(
  props: PageProps<"/[team]/storage/databases/[id]/console">,
) {
  const { id } = await props.params;
  const db = await getDatabase(id);
  if (!db) notFound();

  if (!(await hasCapability("open_database_console"))) {
    const t = await getTranslations("databases.pages.console");
    const tp = await getTranslations("permissions.caps");
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center p-6">
        <EmptyState
          graphic={<DbConsoleLockedArt />}
          title={t("lockedTitle")}
          docs="roles.floorCeiling"
          description={t("lockedDescription", {
            permission: tp("open_database_console.label"),
          })}
        />
      </div>
    );
  }

  const info = await getDatabaseConsoleInfo(id);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <DatabaseConsole
        id={db.id}
        title={{
          label: db.name,
          href: `/storage/databases/${db.id}`,
          settingsHref: `/storage/databases/${db.id}/settings/advanced`,
        }}
        status={db.status}
        instances={info?.instances ?? []}
      />
    </div>
  );
}
