import { useTranslations } from "next-intl";
import { titleClass } from "@/components/shared/page-header";
import { Spinner } from "@/components/ui/spinner";

// The App Deployments tab heading, also the loading state's.
export function DeploymentHistoryHeader({
  inProgress = 0,
}: {
  inProgress?: number;
}) {
  const t = useTranslations("deployments.history");
  return (
    <div className="space-y-1">
      <h2 className={titleClass.section}>{t("title")}</h2>
      {inProgress > 0 && (
        <p className="inline-flex items-center gap-1 text-sm text-foreground">
          <Spinner className="size-3.5" />
          {t("inProgress", { count: inProgress })}
        </p>
      )}
    </div>
  );
}
