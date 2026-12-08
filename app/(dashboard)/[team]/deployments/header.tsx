import { useTranslations } from "next-intl";
import { titleClass } from "@/components/shared/page-header";

export function DeploymentsHeader() {
  const t = useTranslations("deployments.page");
  return (
    <div className="space-y-1">
      <h1 className={titleClass.page}>{t("title")}</h1>
      <p className="text-sm text-muted-foreground">{t("description")}</p>
    </div>
  );
}
