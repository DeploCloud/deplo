import { useTranslations } from "next-intl";
import { PageHeader } from "@/components/shared/page-header";

export default function VariablesLayout(
  props: LayoutProps<"/[team]/variables">,
) {
  const t = useTranslations("env.page");
  return (
    <div className="space-y-6">
      <PageHeader
        docs="env.allApps"
        title={t("title")}
        description={t("description")}
      />
      {props.children}
    </div>
  );
}
