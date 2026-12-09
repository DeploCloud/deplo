import { useTranslations } from "next-intl";
import { PageHeader } from "@/components/shared/page-header";

export function AgentsHeader({ actions }: { actions: React.ReactNode }) {
  const nav = useTranslations("shell.nav.label");
  const t = useTranslations("mcp.page");
  return (
    <PageHeader
      docs="mcp.overview"
      title={nav("aiAgents")}
      description={t("description")}
      actions={actions}
    />
  );
}
