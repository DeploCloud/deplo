import * as React from "react";
import { useTranslations } from "next-intl";
import {
  ArrowUpRight,
  Clock,
  ExternalLink,
  GitBranch,
  GitCommitHorizontal,
  RefreshCw,
  ScrollText,
  Server,
  Zap,
} from "lucide-react";
import Link from "@/components/ui/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CompactLabel } from "@/components/shared/compact-label";
import { StatusBadge } from "@/components/shared/status-badge";
import { Bone, Skeleton } from "@/components/ui/skeleton";
import { DeploymentCreator } from "@/components/apps/deployment-creator";
import { DeploymentCover, WithCover } from "@/components/apps/deployment-cover";
import { describeAppSource } from "@/components/apps/app-source";
import { FrameworkBadge } from "@/components/apps/framework-badge";
import { CommitLink } from "@/components/apps/commit-link";
import { AppContainers } from "@/components/apps/app-containers";
import {
  effectiveFramework,
  supportsFrameworkDetection,
} from "@/lib/apps/framework-catalog";
import { productionHint } from "@/lib/apps/production-summary";
import type { getAppBySlug } from "@/lib/data/apps/listing";
import type { listDeployments } from "@/lib/data/deployments/deployment-queries";
import type { getAppCoverScreenshot } from "@/lib/data/deployments/screenshot";
import { formatBuildDuration, gitProfileUrl, repoCommitUrl } from "@/lib/utils";
import { useFormats } from "@/lib/i18n/format";
import { deploymentTitle } from "@/lib/deploy/redeploy-message";

type AppRow = NonNullable<Awaited<ReturnType<typeof getAppBySlug>>>;
type DeploymentRow = Awaited<ReturnType<typeof listDeployments>>[number];
type Shot = Awaited<ReturnType<typeof getAppCoverScreenshot>>;

function Field({
  label,
  wide,
  children,
}: {
  label: string;
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className={wide ? "min-w-0 sm:col-span-2" : "min-w-0"}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="mt-1 text-sm">{children}</div>
    </div>
  );
}

const row = "flex min-w-0 items-center gap-1.5";

export function ProductionDeploymentCard({
  project,
  prod,
  environmentName,
  shot,
  canConfigure,
  readOnly,
}: {
  project: AppRow;
  prod: DeploymentRow | AppRow["latestDeployment"] | null | undefined;
  /** The App's own Environment, when it lives in a Project. */
  environmentName: string | null;
  shot: Shot;
  canConfigure: boolean;
  readOnly: boolean;
}) {
  const slug = project.slug;
  const t = useTranslations("app.production");
  const sourceWords = useTranslations("newApp.appSource");
  const titles = useTranslations("deployments.titles");
  const f = useFormats();
  const src = describeAppSource(project, sourceWords);
  const hint = productionHint(project, readOnly);
  const framework =
    supportsFrameworkDetection(project.build.buildMethod) &&
    effectiveFramework(project);
  const serverName = prod && "serverName" in prod ? prod.serverName : null;

  // Cells come in pairs; an odd one out takes the whole row, so no grid cell is left empty.
  const cells: { label: string; node: React.ReactNode }[] = !prod
    ? []
    : [
        {
          label: t("source"),
          node: src.isGit ? (
            <>
              <p className={row}>
                <GitBranch className="size-3.5 shrink-0" />
                <span className="truncate">{prod.branch}</span>
              </p>
              <p className={`${row} mt-1.5`}>
                <GitCommitHorizontal className="size-3.5 shrink-0" />
                <CommitLink
                  sha={prod.commitSha}
                  url={repoCommitUrl(project.repo, prod.commitSha)}
                  signature={prod.commitSignature}
                  className="font-mono text-xs text-muted-foreground"
                />
                <span className="truncate text-muted-foreground">
                  {deploymentTitle(titles, prod)}
                </span>
              </p>
            </>
          ) : (
            <p className={row}>
              <src.Icon className="size-3.5 shrink-0" />
              <span className="truncate">{src.label}</span>
            </p>
          ),
        },
        ...(framework
          ? [{ label: t("framework"), node: <FrameworkBadge id={framework} /> }]
          : []),
        {
          label: t("buildTime"),
          node: (
            <p className={row}>
              <Clock className="size-3.5 shrink-0" />
              {formatBuildDuration(prod.buildDurationMs)}
            </p>
          ),
        },
        ...(framework
          ? []
          : [
              ...(serverName
                ? [
                    {
                      label: t("server"),
                      node: (
                        <p className={row}>
                          <Server className="size-3.5 shrink-0" />
                          <span className="truncate">{serverName}</span>
                        </p>
                      ),
                    },
                  ]
                : []),
              {
                label: t("containers"),
                node: (
                  <AppContainers
                    appId={project.id}
                    slug={slug}
                    serverName={serverName}
                  />
                ),
              },
            ]),
      ];

  return (
    <ProdCard
      environmentName={environmentName}
      actions={
        <>
          {prod && (
            <Button size="sm" variant="outline" asChild>
              <Link href={`/apps/${slug}/deployments/${prod.id}`}>
                <ScrollText className="size-4" />
                <CompactLabel>{t("buildLogs")}</CompactLabel>
              </Link>
            </Button>
          )}
          {project.productionUrl && (
            <Button size="sm" variant="outline" asChild>
              <a
                href={project.productionUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink className="size-4" />
                <CompactLabel>{t("visit")}</CompactLabel>
              </a>
            </Button>
          )}
        </>
      }
      footer={
        hint && (
          <HintBar auto={hint.auto}>
            {t.rich(`hint.${hint.kind}`, {
              branch: hint.branch ?? "",
              image: hint.image ?? "",
              code: (c) => <HintCode>{c}</HintCode>,
            })}
          </HintBar>
        )
      }
    >
      {prod ? (
        <WithCover
          cover={
            shot && (
              <DeploymentCover
                deploymentId={shot.deploymentId}
                href={project.productionUrl || prod.url}
                lightUrl={shot.lightUrl}
                darkUrl={shot.darkUrl}
                canRetake={shot.current && canConfigure}
              />
            )
          }
        >
          <div className="grid content-start gap-x-6 gap-y-5 sm:grid-cols-2">
            {project.productionUrl && (
              <Field label={t("domain")} wide>
                <a
                  href={project.productionUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`${row} w-fit max-w-full cursor-pointer font-medium hover:underline`}
                >
                  <span className="truncate">
                    {project.productionUrl.replace(/^https?:\/\//, "")}
                  </span>
                  <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" />
                </a>
              </Field>
            )}
            <Field label={t("status")}>
              <StatusBadge status={prod.status} />
            </Field>
            <Field label={t("created")}>
              <p className={row} suppressHydrationWarning>
                {t("createdBy", { time: f.timeAgoShort(prod.createdAt) })}
                <DeploymentCreator
                  creator={prod.creator}
                  creatorUser={prod.creatorUser}
                  creatorProvider={prod.creatorProvider}
                  creatorUrl={gitProfileUrl(
                    prod.creatorProvider,
                    prod.creator,
                    project.repo?.url,
                  )}
                />
              </p>
            </Field>
            {cells.map((c, i) => (
              <Field
                key={c.label}
                label={c.label}
                wide={i === 0 && cells.length % 2 === 1}
              >
                {c.node}
              </Field>
            ))}
          </div>
        </WithCover>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">{t("none")}</p>
          <Field label={t("source")}>
            <p className={row}>
              <src.Icon className="size-3.5 shrink-0" />
              <span className="truncate">{src.label}</span>
            </p>
          </Field>
        </div>
      )}
    </ProdCard>
  );
}

function ProdCard({
  environmentName,
  actions,
  footer,
  children,
}: {
  environmentName?: string | null;
  actions: React.ReactNode;
  footer: React.ReactNode;
  children: React.ReactNode;
}) {
  const t = useTranslations("app.production");
  return (
    <Card className="overflow-hidden">
      <CardHeader className="flex-row flex-nowrap items-center justify-between gap-3 space-y-0 border-b border-border px-6 py-3">
        <CardTitle className="text-base">
          {environmentName
            ? t("titleIn", { environment: environmentName })
            : t("title")}
        </CardTitle>
        <div className="flex items-center gap-2">{actions}</div>
      </CardHeader>
      <CardContent className="pt-6">{children}</CardContent>
      {footer}
    </Card>
  );
}

function HintCode({ children }: { children: React.ReactNode }) {
  return (
    <code className="rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-xs text-foreground">
      {children}
    </code>
  );
}

function HintBar({
  auto,
  children,
}: {
  auto: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-2 border-t border-border bg-surface px-6 py-3 text-sm text-muted-foreground">
      {auto ? (
        <Zap className="size-3.5 shrink-0" />
      ) : (
        <RefreshCw className="size-3.5 shrink-0" />
      )}
      <p>{children}</p>
    </div>
  );
}

// Shaped like the common case: a git App with a detected framework and a domain.
export function ProductionDeploymentCardSkeleton() {
  const t = useTranslations("app.production");
  return (
    <ProdCard
      actions={
        <>
          <Bone box>
            <Button size="sm" variant="outline" disabled>
              <ScrollText className="size-4" />
              <CompactLabel>{t("buildLogs")}</CompactLabel>
            </Button>
          </Bone>
          <Bone box>
            <Button size="sm" variant="outline" disabled>
              <ExternalLink className="size-4" />
              <CompactLabel>{t("visit")}</CompactLabel>
            </Button>
          </Bone>
        </>
      }
      footer={
        <HintBar auto>
          <Bone>
            {t.rich("hint.branch", {
              branch: "main",
              code: (c) => <HintCode>{c}</HintCode>,
            })}
          </Bone>
        </HintBar>
      }
    >
      <div className="grid content-start gap-x-6 gap-y-5 sm:grid-cols-2">
        <Field label={t("domain")} wide>
          <span className={`${row} w-fit max-w-full font-medium`}>
            <Bone>web-app.example.com</Bone>
            <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" />
          </span>
        </Field>
        <Field label={t("status")}>
          <Bone box>
            <StatusBadge status="ready" />
          </Bone>
        </Field>
        <Field label={t("created")}>
          <p className={row}>
            <Bone>{t("skeletonCreated")}</Bone>
          </p>
        </Field>
        <Field label={t("source")} wide>
          <p className={row}>
            <Bone>main</Bone>
          </p>
          <p className={`${row} mt-1.5`}>
            <Bone>{t("skeletonCommit")}</Bone>
          </p>
        </Field>
        <Field label={t("framework")}>
          <span className="inline-flex items-center gap-1.5">
            <Skeleton className="size-3.5 shrink-0" />
            <Bone>Vite</Bone>
          </span>
        </Field>
        <Field label={t("buildTime")}>
          <p className={row}>
            <Bone>1m 30s</Bone>
          </p>
        </Field>
      </div>
    </ProdCard>
  );
}
