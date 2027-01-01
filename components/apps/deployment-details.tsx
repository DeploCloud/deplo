import * as React from "react";
import { useTranslations } from "next-intl";
import {
  ArrowLeft,
  Clock,
  ExternalLink,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  Globe,
  Hammer,
  Rocket,
  Server,
} from "lucide-react";
import Link from "@/components/ui/link";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Bone } from "@/components/ui/skeleton";
import { StatusDot } from "@/components/shared/status-badge";
import { DeploymentCreator } from "@/components/apps/deployment-creator";
import { CommitLink } from "@/components/apps/commit-link";
import { FrameworkBadge } from "@/components/apps/framework-badge";
import { BuildDuration } from "@/components/apps/build-duration";
import { RollbackButton } from "@/components/apps/rollback-deployment";
import { WithCover } from "@/components/apps/deployment-cover";
import { CompactLabel } from "@/components/shared/compact-label";
import { DocsLink } from "@/components/ui/docs-link";
import type { AppSourceDescriptor } from "@/components/apps/app-source";
import type { Deployment } from "@/lib/types/deployment";
import type { DomainStatus } from "@/lib/types/domain";
import { cn } from "@/lib/utils";
import { useFormats } from "@/lib/i18n/format";
import { type DeploymentDomain, DomainAlert } from "./deployment-domains";
import { SHORTCUTS } from "./deployment-shortcuts";
import { deploymentTitle } from "@/lib/deploy/redeploy-message";

const row = "flex min-w-0 items-center gap-1.5";
const icon = "size-3.5 shrink-0 text-muted-foreground";

// A preview's host carries no status; a domain behind Cloudflare or a proxy is a working one.
export const domainServes = (status: DomainStatus | null) =>
  !status || status === "valid" || status === "cloudflare";

function Cell({
  label,
  wide,
  children,
}: {
  label: string;
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("min-w-0", wide && "sm:col-span-2 xl:col-span-4")}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="mt-1.5 text-sm">{children}</div>
    </div>
  );
}

export function DeploymentDetailsCard({
  slug,
  deployment: d,
  environmentName,
  cover,
  source,
  prUrl,
  commitUrl,
  creatorUrl,
  domains,
  canRollbackApps,
}: {
  slug: string;
  deployment: Deployment & {
    canRollback: boolean;
    rollbackRebuilds: boolean;
  };
  /** The App's own Environment, when it lives in a Project. */
  environmentName: string | null;
  cover: React.ReactNode;
  source: AppSourceDescriptor;
  prUrl: string | null;
  commitUrl: string | null;
  creatorUrl: string | null;
  domains: DeploymentDomain[];
  canRollbackApps: boolean;
}) {
  const t = useTranslations("deployments.details");
  const ts = useTranslations("shared.status");
  const titles = useTranslations("deployments.titles");
  const f = useFormats();
  const [first, ...more] = domains;
  return (
    <DetailsFrame
      actions={
        <>
          {d.canRollback && (
            <RollbackButton
              id={d.id}
              appSlug={slug}
              commitSha={d.commitSha}
              commitMessage={d.commitMessage}
              rebuild={d.rollbackRebuilds}
              can={canRollbackApps}
            />
          )}
          {d.url && (
            <Button variant="outline" size="sm" asChild>
              <a href={d.url} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="size-4" />
                <CompactLabel>{t("visit")}</CompactLabel>
              </a>
            </Button>
          )}
        </>
      }
    >
      <WithCover cover={cover}>
        <div className="grid content-start gap-x-6 gap-y-5 sm:grid-cols-2 xl:grid-cols-4">
          <Cell label={t("created")}>
            <span className={row}>
              <DeploymentCreator
                creator={d.creator}
                creatorUser={d.creatorUser}
                creatorProvider={d.creatorProvider}
                creatorUrl={creatorUrl}
                className="font-medium"
              />
              <span
                className="shrink-0 text-muted-foreground"
                suppressHydrationWarning
              >
                {f.timeAgoShort(d.createdAt)}
              </span>
            </span>
          </Cell>
          <Cell label={t("status")}>
            <span className={row}>
              <StatusDot status={d.status} />
              <span className="font-medium">{ts(d.status)}</span>
              {d.status === "error" && (
                <DocsLink
                  topic="troubleshooting.deploys"
                  label={t("whatToDo")}
                  className="ml-2"
                />
              )}
            </span>
          </Cell>
          <Cell label={t("duration")}>
            <span className={row}>
              <Clock className={icon} />
              <BuildDuration
                status={d.status}
                startedAt={d.startedAt}
                buildDurationMs={d.buildDurationMs}
                className="font-medium"
              />
            </span>
          </Cell>
          <Cell label={t("environment")}>
            <span className={row}>
              <Rocket className={icon} />
              <span className="font-medium">
                {d.environment === "production"
                  ? (environmentName ?? t("production"))
                  : t("preview")}
              </span>
            </span>
          </Cell>
          {first && (
            <Cell label={t("domains")} wide>
              <a
                href={first.url}
                target="_blank"
                rel="noopener noreferrer"
                className={`${row} w-fit max-w-full font-medium hover:underline`}
              >
                {domainServes(first.status) ? (
                  <Globe className={icon} />
                ) : (
                  <DomainAlert status={first.status} />
                )}
                <span className="truncate">{first.host}</span>
                {more.length > 0 && (
                  <span className="rounded-full bg-secondary px-1.5 py-0.5 text-[11px] leading-none text-secondary-foreground">
                    +{more.length}
                  </span>
                )}
              </a>
            </Cell>
          )}
          <Cell label={t("source")} wide>
            <div className="space-y-1.5">
              {source.isGit ? (
                <p className={row}>
                  <GitBranch className={icon} />
                  <span className="truncate font-mono text-[13px]">
                    {d.branch}
                  </span>
                  {d.prNumber != null && (
                    <span className={`${row} text-muted-foreground`}>
                      <GitPullRequest className="size-3.5 shrink-0" />
                      {prUrl ? (
                        <a
                          href={prUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="hover:underline"
                        >
                          #{d.prNumber}
                        </a>
                      ) : (
                        `#${d.prNumber}`
                      )}
                    </span>
                  )}
                </p>
              ) : (
                <p className={row}>
                  <source.Icon className={icon} />
                  <span className="truncate">{source.label}</span>
                </p>
              )}
              <p className={row}>
                <GitCommitHorizontal className={icon} />
                {d.commitSha && (
                  <CommitLink
                    sha={d.commitSha}
                    url={commitUrl}
                    signature={d.commitSignature}
                    className="font-mono text-[13px]"
                  />
                )}
                <span className="truncate">{deploymentTitle(titles, d)}</span>
              </p>
            </div>
          </Cell>
        </div>
      </WithCover>
    </DetailsFrame>
  );
}

// Below md the frame's own back link stands in for it.
export function BackToDeployments({ slug }: { slug: string }) {
  const t = useTranslations("deployments.details");
  return (
    <Button
      variant="ghost"
      size="sm"
      asChild
      className="-ml-2 text-muted-foreground max-md:hidden"
    >
      <Link href={`/apps/${slug}/deployments`}>
        <ArrowLeft className="size-4" />
        {t("back")}
      </Link>
    </Button>
  );
}

function DetailsFrame({
  actions,
  children,
}: {
  actions: React.ReactNode;
  children: React.ReactNode;
}) {
  const t = useTranslations("deployments.details");
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3">
        <p className="text-sm font-semibold">{t("title")}</p>
        <div className="flex items-center gap-2">{actions}</div>
      </div>
      <div className="p-5">{children}</div>
    </Card>
  );
}

// Shaped like a git App's live production deployment.
export function DeploymentDetailsCardSkeleton() {
  const t = useTranslations("deployments.details");
  const ts = useTranslations("shared.status");
  return (
    <DetailsFrame
      actions={
        <Bone box>
          <Button variant="outline" size="sm" disabled>
            <ExternalLink className="size-4" />
            <CompactLabel>{t("visit")}</CompactLabel>
          </Button>
        </Bone>
      }
    >
      <div className="grid content-start gap-x-6 gap-y-5 sm:grid-cols-2 xl:grid-cols-4">
        <Cell label={t("created")}>
          <span className={row}>
            <Bone>{t("skeletonCreated")}</Bone>
          </span>
        </Cell>
        <Cell label={t("status")}>
          <span className={row}>
            <Bone>{ts("ready")}</Bone>
          </span>
        </Cell>
        <Cell label={t("duration")}>
          <span className={row}>
            <Clock className={icon} />
            <Bone>1m 30s</Bone>
          </span>
        </Cell>
        <Cell label={t("environment")}>
          <span className={row}>
            <Rocket className={icon} />
            <Bone>{t("production")}</Bone>
          </span>
        </Cell>
        <Cell label={t("domains")} wide>
          <span className={`${row} w-fit max-w-full font-medium`}>
            <Globe className={icon} />
            <Bone>web-app.example.com</Bone>
          </span>
        </Cell>
        <Cell label={t("source")} wide>
          <div className="space-y-1.5">
            <p className={row}>
              <GitBranch className={icon} />
              <Bone className="font-mono text-[13px]">main</Bone>
            </p>
            <p className={row}>
              <GitCommitHorizontal className={icon} />
              <Bone>{t("skeletonCommit")}</Bone>
            </p>
          </div>
        </Cell>
      </div>
    </DetailsFrame>
  );
}

export function DeploymentSummary({
  framework,
  method,
  serverName,
  buildServerName,
}: {
  framework: string | null;
  /** Null when nothing was built: the app runs a ready-made image. */
  method: string | null;
  serverName: string | null;
  buildServerName: string | null;
}) {
  const t = useTranslations("deployments.details");
  return (
    <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2 xl:grid-cols-4">
      {framework && (
        <Cell label={t("framework")}>
          <FrameworkBadge id={framework} className="font-medium" />
        </Cell>
      )}
      {method && (
        <Cell label={t("builtWith")}>
          <span className={row}>
            <Hammer className={icon} />
            <span className="font-medium">{method}</span>
          </span>
        </Cell>
      )}
      {serverName && (
        <Cell label={t("runsOn")}>
          <span className={row}>
            <Server className={icon} />
            <span className="truncate font-medium">{serverName}</span>
          </span>
        </Cell>
      )}
      {buildServerName && (
        <Cell label={t("builtOn")}>
          <span className={row}>
            <Server className={icon} />
            <span className="truncate font-medium">{buildServerName}</span>
          </span>
        </Cell>
      )}
    </div>
  );
}

export type ShortcutKey = (typeof SHORTCUTS)[number]["key"];
