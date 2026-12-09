import { useTranslations } from "next-intl";

import { PageHeader } from "@/components/shared/page-header";

export default function ActivityLayout(props: LayoutProps<"/[team]/activity">) {
  const t = useTranslations("monitoring.activity");
  return (
    <div className="space-y-2">
      <PageHeader
        docs="team.activity"
        title={t("title")}
        description={t("description")}
      />
      {props.children}
    </div>
  );
}
