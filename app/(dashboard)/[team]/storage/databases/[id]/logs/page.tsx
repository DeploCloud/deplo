import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getDatabase } from "@/lib/data/databases/rows";
import { getDatabaseLogsInfo } from "@/lib/data/database-console";
import { DatabaseLogs } from "@/components/storage/database-logs";
import { hasCapability } from "@/lib/membership";
import { EmptyState } from "@/components/shared/empty-state";
import { AppLogsLockedArt } from "@/components/art/access";
import { DEFAULT_LOG_RANGE_DAYS } from "@/lib/types/deployment";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav.label");
  return { title: t("logs") };
}

export default async function DatabaseLogsPage(
  props: PageProps<"/[team]/storage/databases/[id]/logs">,
) {
  const { id } = await props.params;
  const db = await getDatabase(id);
  if (!db) notFound();

  if (!(await hasCapability("view_logs"))) {
    const t = await getTranslations("databases.pages.logs");
    const tp = await getTranslations("permissions.caps");
    return (
      <EmptyState
        graphic={<AppLogsLockedArt />}
        title={t("lockedTitle")}
        docs="roles.floorCeiling"
        description={t("lockedDescription", {
          permission: tp("view_logs.label"),
        })}
      />
    );
  }

  const info = await getDatabaseLogsInfo(id);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <DatabaseLogs
        id={db.id}
        title={{ label: db.name, href: `/storage/databases/${db.id}` }}
        status={db.status}
        instances={info?.instances ?? []}
        streamable={!!info?.streamable}
        supportsTimeline={!!info?.supportsTimeline}
        logMaxDays={info?.logMaxDays ?? DEFAULT_LOG_RANGE_DAYS}
      />
    </div>
  );
}
