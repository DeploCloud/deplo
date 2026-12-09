import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { logoSrc } from "@/lib/apps/logo-src";
import { getDatabase } from "@/lib/data/databases/rows";
import { PageHeader } from "@/components/shared/page-header";
import { ScopedActivity } from "@/components/activity/scoped-activity";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav.label");
  return { title: t("activity") };
}

export default async function DatabaseActivityPage(
  props: PageProps<"/[team]/storage/databases/[id]/activity">,
) {
  const { id } = await props.params;
  const db = await getDatabase(id);
  if (!db) notFound();
  const t = await getTranslations("databases.pages");
  const tn = await getTranslations("shell.nav.label");
  const ta = await getTranslations("app.pages.activity");

  return (
    <div className="space-y-5">
      <PageHeader
        level="section"
        title={tn("activity")}
        docs="team.activity"
        description={t("activityDescription")}
      />
      <ScopedActivity
        scope={{ kind: "resource", resourceId: db.id }}
        base={`/storage/databases/${id}/activity`}
        searchParams={await props.searchParams}
        emptyDescription={ta("emptyDescription")}
        databaseLinks={{
          [db.id]: {
            name: db.name,
            logo: logoSrc("database", db.id, db.logo),
            type: db.type,
          },
        }}
      />
    </div>
  );
}
