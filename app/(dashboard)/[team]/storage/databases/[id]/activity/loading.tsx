import { useTranslations } from "next-intl";
import { PageHeader } from "@/components/shared/page-header";
import { ScopedActivitySkeleton } from "@/components/activity/scoped-activity-skeleton";

export default function Loading() {
  const t = useTranslations("databases.pages");
  const tn = useTranslations("shell.nav.label");
  return (
    <div className="space-y-5" aria-busy>
      <PageHeader
        level="section"
        title={tn("activity")}
        docs="team.activity"
        description={t("activityDescription")}
      />
      <ScopedActivitySkeleton />
    </div>
  );
}
