import { GitPullRequest, RotateCcwClock, RotateCw } from "lucide-react";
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
  return (
    <>
      {prNumber ? (
        <Tag
          tip={`Built for pull request #${prNumber}`}
          icon={<GitPullRequest className="size-3" />}
        >
          {prNumber}
        </Tag>
      ) : null}
      {rollbackOf ? (
        <Tag
          tip="This deployment put the app back on an earlier build"
          icon={<RotateCcwClock className="size-3" />}
        >
          Rollback
        </Tag>
      ) : null}
      {redeploy ? (
        <Tag
          tip="Built again from the same commit"
          icon={<RotateCw className="size-3" />}
        >
          Redeploy
        </Tag>
      ) : null}
    </>
  );
}
