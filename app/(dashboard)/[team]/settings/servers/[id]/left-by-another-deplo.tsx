import { useTranslations } from "next-intl";

import type { LeftByAnotherDeplo } from "@/lib/data/servers/panel-claim";

// What another Deplo left here (ADR-0050): said once it is set aside, and its Apps listed while they remain.
export function LeftByAnotherDeploNote({
  state,
}: {
  state: LeftByAnotherDeplo;
}) {
  const t = useTranslations("servers.detail.leftBehind");
  const apps = [...new Set(state.left.map((l) => l.app))].sort();
  const count = (kind: string) =>
    state.left.filter((l) => l.kind === kind).length;
  const containers = count("container");
  const volumes = count("volume");
  const what =
    containers && volumes
      ? t("both", {
          containers: t("containers", { count: containers }),
          volumes: t("volumes", { count: volumes }),
        })
      : containers
        ? t("containers", { count: containers })
        : t("volumes", { count: volumes });
  return (
    <div className="max-w-2xl space-y-1 text-sm">
      <p className="text-muted-foreground">{t("setAside")}</p>
      {apps.length > 0 && (
        <p className="text-muted-foreground">
          {t("untouched", { what })}{" "}
          <span className="text-foreground">{apps.join(", ")}</span>
        </p>
      )}
    </div>
  );
}
