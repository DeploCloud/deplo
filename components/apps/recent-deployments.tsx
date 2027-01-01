import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import { ArrowRight, GitBranch } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Bone } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/shared/status-badge";
import { DeploymentTags } from "@/components/apps/deployment-tags";
import {
  deploymentTitle,
  withRedeployMessages,
} from "@/lib/deploy/redeploy-message";
import { EmptyState } from "@/components/shared/empty-state";
import { CommitLink } from "@/components/apps/commit-link";
import { titleClass } from "@/components/shared/page-header";
import { formatBuildDuration } from "@/lib/utils";
import type { listDeployments } from "@/lib/data/deployments/deployment-queries";
import { RecentNoDeploymentsArt } from "@/components/art/apps";
import { useFormats } from "@/lib/i18n/format";

type DeploymentRow = Awaited<ReturnType<typeof listDeployments>>[number];

const ROW =
  "flex items-center gap-4 border-b border-border px-4 py-3 last:border-0";

function Section({
  seeAll,
  children,
}: {
  seeAll: React.ReactNode;
  children: React.ReactNode;
}) {
  const t = useTranslations("deployments.recent");
  return (
    <div id="deployments" className="space-y-3">
      <div className="flex flex-row items-center justify-between">
        <h2 className={titleClass.section}>{t("title")}</h2>
        {seeAll}
      </div>
      {children}
    </div>
  );
}

// The App overview's four latest deployments, canceled builds left to the full list.
export function RecentDeployments({
  slug,
  deployments,
  currentId,
}: {
  slug: string;
  deployments: DeploymentRow[];
  currentId?: string;
}) {
  const t = useTranslations("deployments");
  const titles = useTranslations("deployments.titles");
  const f = useFormats();
  const recent = withRedeployMessages(deployments)
    .filter((d) => d.status !== "canceled")
    .slice(0, 4);
  return (
    <Section
      seeAll={
        deployments.length > recent.length && (
          <Button
            variant="ghost"
            size="sm"
            asChild
            className="-mr-2 text-muted-foreground hover:text-foreground"
          >
            <Link href={`/apps/${slug}/deployments`}>
              {t("recent.seeAll")}
              <ArrowRight className="size-4" />
            </Link>
          </Button>
        )
      }
    >
      {deployments.length === 0 ? (
        <EmptyState
          graphic={<RecentNoDeploymentsArt />}
          title={t("empty.title")}
          docs="deploy.trace"
          description={t("empty.app")}
        />
      ) : (
        recent.length > 0 && (
          <div className="overflow-hidden rounded-xl border border-border">
            {recent.map((d) => (
              <Link
                key={d.id}
                href={`/apps/${slug}/deployments/${d.id}`}
                className={`${ROW} cursor-pointer hover:bg-surface`}
              >
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 text-sm font-medium sm:line-clamp-1">
                    {deploymentTitle(titles, d)}
                  </p>
                  <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
                    <CommitLink
                      sha={d.commitSha}
                      url={d.commitUrl}
                      signature={d.commitSignature}
                      className="font-mono"
                    />
                    {d.branch && (
                      <>
                        <GitBranch className="size-3" />
                        {d.branch}
                      </>
                    )}
                    <DeploymentTags
                      prNumber={d.prNumber}
                      rollbackOf={d.rollbackOf}
                      redeploy={d.redeploy}
                    />
                    {d.id === currentId && (
                      <Badge variant="outline" className="px-1.5 py-0 text-xs">
                        {t("recent.current")}
                      </Badge>
                    )}
                  </p>
                </div>
                <span className="hidden text-xs text-muted-foreground sm:inline">
                  {formatBuildDuration(d.buildDurationMs)}
                </span>
                <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-4">
                  <StatusBadge status={d.status} />
                  <span
                    className="text-xs text-muted-foreground"
                    suppressHydrationWarning
                  >
                    {f.timeAgoShort(d.createdAt)}
                  </span>
                </div>
              </Link>
            ))}
          </div>
        )
      )}
    </Section>
  );
}

export function RecentDeploymentsSkeleton() {
  const t = useTranslations("deployments.recent");
  return (
    <Section
      seeAll={
        <Bone box className="-mr-2">
          <Button variant="ghost" size="sm" disabled>
            {t("seeAll")}
            <ArrowRight className="size-4" />
          </Button>
        </Bone>
      }
    >
      <div className="overflow-hidden rounded-xl border border-border">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className={ROW}>
            <div className="min-w-0 flex-1">
              <p className="line-clamp-1 text-sm font-medium">
                <Bone>{t("skeletonCommit")}</Bone>
              </p>
              <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                <Bone>a1b2c3d main</Bone>
              </p>
            </div>
            <span className="hidden text-xs text-muted-foreground sm:inline">
              <Bone>1m 30s</Bone>
            </span>
            <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-4">
              <Bone box>
                <StatusBadge status="ready" />
              </Bone>
              <span className="text-xs text-muted-foreground">
                <Bone>2d ago</Bone>
              </span>
            </div>
          </div>
        ))}
      </div>
    </Section>
  );
}
