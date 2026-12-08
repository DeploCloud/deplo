import { useTranslations } from "next-intl";
import { PageHeader } from "@/components/shared/page-header";

// Tab headings the page and its loading state both draw.
export function AppMonitoringHeader({ actions }: { actions: React.ReactNode }) {
  const t = useTranslations("app.monitoring");
  return (
    <PageHeader
      level="section"
      docs="monitoring.overview"
      title={t("title")}
      description={t("description")}
      actions={actions}
    />
  );
}

export function AppActivityHeader() {
  const t = useTranslations("app.activity");
  return (
    <PageHeader
      level="section"
      title={t("title")}
      docs="team.activity"
      description={t("description")}
    />
  );
}
