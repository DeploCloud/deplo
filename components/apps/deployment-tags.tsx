import { GitPullRequest, RotateCcwClock, RotateCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { SimpleTooltip } from "@/components/ui/tooltip";

function Tag({
  tip,
  icon,
  children,
}: {
  tip: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <SimpleTooltip content={tip}>
      <Badge
        variant="outline"
        className="gap-1 px-1.5 py-0 text-xs font-normal"
      >
        {icon}
        {children}
      </Badge>
    </SimpleTooltip>
  );
}

export function DeploymentTags({
  prNumber,
  rollbackOf,
  redeploy,
}: {
  prNumber?: number | null;
  rollbackOf?: string | null;
  redeploy?: boolean;
}) {
  const t = useTranslations("deployments.tags");
  return (
    <>
      {prNumber ? (
        <Tag
          tip={t("pullRequestTip", { number: prNumber })}
          icon={<GitPullRequest className="size-3" />}
        >
          {prNumber}
        </Tag>
      ) : null}
      {rollbackOf ? (
        <Tag
          tip={t("rollbackTip")}
          icon={<RotateCcwClock className="size-3" />}
        >
          {t("rollback")}
        </Tag>
      ) : null}
      {redeploy ? (
        <Tag tip={t("redeployTip")} icon={<RotateCw className="size-3" />}>
          {t("redeploy")}
        </Tag>
      ) : null}
    </>
  );
}
