"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import { useRouter } from "@/lib/nav";
import { MoreHorizontal, GitBranch, TriangleAlert } from "lucide-react";
import { GitProviderIcon } from "@/components/shared/brand-icons";
import { describeAppSource } from "@/components/apps/app-source";
import { Card } from "@/components/ui/card";
import { Bone } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { AppLogo } from "@/components/shared/project-logo";
import { AppStatusIndicator } from "@/components/apps/app-status-dot/status-renderer";
import { AppCardMenu } from "@/components/apps/app-card-menu";
import { SuspendedBadge } from "@/components/teams/suspended-badge";
import type { OverviewAppStateView } from "./apps-grid/overview-state";
import {
  RenameInput,
  useInlineRename,
} from "@/components/shared/inline-rename";
import { RENAME_APP } from "@/components/apps/app-title";
import { DeleteAppDialog } from "@/components/apps/delete-app-dialog";
import { cn, repoCredentialMissing } from "@/lib/utils";
import { SlotChips } from "@/components/extensions/slot-chips";
import type { AppSummary } from "@/lib/data/apps/summary";
import { SecurityShield } from "@/components/security-updates/security-shield";
import { useFormats } from "@/lib/i18n/format";
import { HOVER_REVEAL } from "@/components/motion/hover-reveal";
import { Pulse } from "@/components/motion/pulse";
import type { FolderRef, ProjectRef } from "./apps-grid/grid-contract";
import { deploymentTitle } from "@/lib/deploy/redeploy-message";

function cardStatus(project: AppSummary, liveState?: OverviewAppStateView) {
  return {
    status: liveState?.status ?? project.status,
    neverDeployed:
      liveState?.neverDeployed ??
      (project.status === "idle" && project.latestDeployment == null),
  };
}

function LiveCardStatusDot({
  project,
  liveState,
}: {
  project: AppSummary;
  liveState?: OverviewAppStateView;
}) {
  const t = useTranslations("shared.status");
  const { status, neverDeployed } = cardStatus(project, liveState);
  // DEP-279: a grey dot reads as "stopped"; a suspended App says why.
  if (project.readOnly) return <SuspendedBadge label={t("suspended")} />;
  const statusLabel = t(neverDeployed ? "notDeployed" : status);
  return (
    <span title={statusLabel} className="inline-flex items-center">
      <AppStatusIndicator
        status={status}
        runtime={liveState?.runtime ?? null}
        neverDeployed={neverDeployed}
        restartsPaused={
          liveState?.restartsPaused ?? project.restartsPausedAt != null
        }
      />
    </span>
  );
}

export function AppCard({
  project,
  liveState,
  view = "grid",
  dragHandle,
  dragActive = false,
  folders,
  projects,
  canMoveApps = false,
  environments,
  onDeleted,
  onMoved,
  onMoveFailed,
}: {
  project: AppSummary;
  liveState?: OverviewAppStateView;
  view?: "grid" | "list";
  dragHandle?: React.ReactNode;
  dragActive?: boolean;
  folders?: FolderRef[];
  projects?: ProjectRef[];
  canMoveApps?: boolean;
  environments?: { id: string; name: string }[];
  onDeleted?: () => void;
  onMoved?: () => void;
  onMoveFailed?: () => void;
}) {
  const t = useTranslations("overview.appCard");
  const router = useRouter();
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const rename = useInlineRename(
    project.id,
    project.name,
    RENAME_APP,
    t("renamed"),
  );
  const dep = project.latestDeployment;
  const sourceWords = useTranslations("newApp.appSource");
  const titles = useTranslations("deployments.titles");
  const ts = useTranslations("shared");
  const f = useFormats();
  const nonGit = project.repo ? null : describeAppSource(project, sourceWords);

  const { status, neverDeployed } = cardStatus(project, liveState);

  const href = `/apps/${project.slug}`;

  const actions = (
    <div className="pointer-events-auto relative z-10 flex items-center gap-1">
      {project.securityUpdates && (
        <SecurityShield {...project.securityUpdates} />
      )}
      <LiveCardStatusDot project={project} liveState={liveState} />
      <span className={HOVER_REVEAL}>{dragHandle}</span>
      <div
        data-card-actions
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
      >
        <AppCardMenu
          project={project}
          status={status}
          neverDeployed={neverDeployed}
          folders={folders}
          projects={projects}
          canMoveApps={canMoveApps}
          environments={environments}
          onRename={rename.start}
          onDelete={() => setConfirmOpen(true)}
          onMoved={onMoved}
          onMoveFailed={onMoveFailed}
        />
      </div>
    </div>
  );

  const confirm = (
    <>
      <DeleteAppDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        appId={project.id}
        name={project.name}
        onDeleted={() => {
          onDeleted?.();
          router.refresh();
        }}
      />
    </>
  );

  const title = rename.editing ? (
    <RenameInput rename={rename} label={t("nameLabel")} />
  ) : (
    <span className="flex items-center gap-2">
      <span className="truncate font-medium">{rename.name}</span>
      {/* An app that is dragged or on its way to another server has nothing to open. */}
      {!dragActive && (
        <SlotChips
          slot="app.badge"
          id={project.id}
          on={{ appId: project.id }}
        />
      )}
    </span>
  );

  const overlayLink = (
    <Link
      href={href}
      aria-label={ts("open", { name: rename.name })}
      tabIndex={dragActive ? -1 : undefined}
      aria-hidden={dragActive || undefined}
      className={cn(
        "absolute inset-0 z-0 rounded-xl",
        dragActive ? "pointer-events-none cursor-default" : "cursor-pointer",
      )}
    />
  );

  const subtitle = project.productionUrl ? (
    <a
      href={project.productionUrl}
      target="_blank"
      rel="noreferrer"
      tabIndex={dragActive ? -1 : undefined}
      className={cn(
        "relative z-[1] mt-1 inline-block max-w-full truncate align-top text-xs text-muted-foreground hover:text-foreground hover:underline max-md:-my-2 max-md:mt-0 max-md:py-2",
        dragActive ? "pointer-events-none" : "pointer-events-auto",
      )}
    >
      {project.productionUrl.replace(/^https?:\/\//, "")}
    </a>
  ) : (
    <p className="mt-1 truncate text-xs text-muted-foreground">
      {project.composeStack && !project.storeManaged
        ? t("composeApp")
        : t("application")}
    </p>
  );

  const identity = project.repo ? (
    <>
      <GitProviderIcon
        provider={project.repo.provider}
        className="size-3.5 shrink-0"
      />
      <span className="min-w-0 truncate">{project.repo.repo}</span>
      {repoCredentialMissing(project) && (
        <SimpleTooltip content={t("noGithubApp")}>
          <TriangleAlert className="pointer-events-auto size-3.5 shrink-0 text-[var(--warning)]" />
        </SimpleTooltip>
      )}
    </>
  ) : nonGit ? (
    <>
      <nonGit.Icon className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate">{nonGit.label}</span>
    </>
  ) : null;

  const cardInner =
    view === "list" ? (
      <Card className="group relative flex items-center gap-4 p-4 transition-colors hover:border-foreground/20">
        {overlayLink}
        <div className="pointer-events-none relative z-[1] flex min-w-0 flex-1 items-center gap-4">
          <AppLogo logo={project.logo} tone={project.logoTone} size={36} />
          <div className="min-w-0 flex-1">
            {title}
            {subtitle}
          </div>

          {dep ? (
            <div className="hidden items-center gap-2 text-xs text-muted-foreground md:flex">
              <span className="whitespace-nowrap" suppressHydrationWarning>
                {f.timeAgoShort(dep.createdAt)}
              </span>
              {project.repo && (
                <>
                  <span className="text-muted-foreground/40">{t("on")}</span>
                  <GitBranch className="size-3 shrink-0" />
                  <span className="max-w-32 truncate">{dep.branch}</span>
                </>
              )}
            </div>
          ) : (
            <span className="hidden text-xs whitespace-nowrap text-muted-foreground md:inline">
              {t("noDeployments")}
            </span>
          )}

          {identity && (
            <div className="hidden max-w-48 items-center gap-1.5 text-xs text-muted-foreground lg:flex">
              {identity}
            </div>
          )}
        </div>

        {actions}
        {confirm}
      </Card>
    ) : (
      <Card className="group relative flex flex-col gap-4 p-5 transition-colors hover:border-foreground/20">
        {overlayLink}

        <div className="pointer-events-none relative z-[1] flex flex-1 flex-col gap-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <AppLogo logo={project.logo} tone={project.logoTone} size={36} />
              <div className="min-w-0 flex-1">
                {title}
                {subtitle}
              </div>
            </div>

            {actions}
          </div>

          {dep ? (
            <div className="rounded-xl border border-border bg-surface p-3">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                {dep.commitSha && (
                  <code className="shrink-0 font-mono text-foreground">
                    {dep.commitSha.slice(0, 7)}
                  </code>
                )}
                <span className="min-w-0 flex-1 truncate">
                  {deploymentTitle(titles, dep)}
                </span>
              </div>
              <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                <span className="shrink-0" suppressHydrationWarning>
                  {f.timeAgoShort(dep.createdAt)}
                </span>
                {project.repo ? (
                  <>
                    <span className="shrink-0 text-muted-foreground/40">
                      {t("on")}
                    </span>
                    <GitBranch className="size-3 shrink-0" />
                    <span className="min-w-0 truncate">{dep.branch}</span>
                    <span className="shrink-0 text-muted-foreground/40">·</span>
                    {identity}
                  </>
                ) : (
                  identity && (
                    <>
                      <span className="shrink-0 text-muted-foreground/40">
                        ·
                      </span>
                      {identity}
                    </>
                  )
                )}
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-border p-3 text-xs text-muted-foreground">
              {t("noDeployments")}
              {identity && (
                <div className="mt-2 flex items-center gap-1.5">{identity}</div>
              )}
            </div>
          )}
        </div>

        {confirm}
      </Card>
    );

  if (project.migrationRunId)
    return (
      <Pulse from={0.7}>
        <div
          inert
          aria-busy
          title={t("migrating")}
          className="pointer-events-none opacity-70 select-none"
        >
          {cardInner}
        </div>
      </Pulse>
    );

  return cardInner;
}

/** One app card while the Overview loads, on the card's own frame. */
export function AppCardSkeleton({ view = "grid" }: { view?: "grid" | "list" }) {
  const t = useTranslations("overview.appCard");
  const logo = (
    <Bone box className="shrink-0">
      <AppLogo logo={null} size={36} />
    </Bone>
  );
  const name = (
    <span className="block truncate font-medium">
      <Bone>app-name</Bone>
    </span>
  );
  const subtitle = (
    <span className="relative z-[1] mt-1 inline-block max-w-full truncate align-top text-xs text-muted-foreground max-md:-my-2 max-md:mt-0 max-md:py-2">
      <Bone>app-name.example.com</Bone>
    </span>
  );
  const actions = (
    <div className="pointer-events-auto relative z-10 flex items-center gap-1">
      <span className="inline-flex items-center">
        <Bone box className="rounded-full">
          <AppStatusIndicator status="active" runtime={null} />
        </Bone>
      </span>
      <div>
        <Button variant="ghost" size="icon-sm" aria-label={t("menu")} disabled>
          <MoreHorizontal className="size-4" />
        </Button>
      </div>
    </div>
  );
  if (view === "list")
    return (
      <Card className="group relative flex items-center gap-4 p-4">
        <div className="pointer-events-none relative z-[1] flex min-w-0 flex-1 items-center gap-4">
          {logo}
          <div className="min-w-0 flex-1">
            {name}
            {subtitle}
          </div>
          <div className="hidden items-center gap-2 text-xs text-muted-foreground md:flex">
            <span className="whitespace-nowrap">
              <Bone>2mo ago</Bone>
            </span>
          </div>
        </div>
        {actions}
      </Card>
    );
  return (
    <Card className="group relative flex flex-col gap-4 p-5">
      <div className="pointer-events-none relative z-[1] flex flex-1 flex-col gap-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            {logo}
            <div className="min-w-0 flex-1">
              {name}
              {subtitle}
            </div>
          </div>
          {actions}
        </div>
        <div className="rounded-xl border border-border bg-surface p-3">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <code className="shrink-0 font-mono text-foreground">
              <Bone>0000000</Bone>
            </code>
            <span className="min-w-0 flex-1 truncate">
              <Bone>{t("skeletonCommit")}</Bone>
            </span>
          </div>
          <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
            <span className="shrink-0">
              <Bone>2mo ago</Bone>
            </span>
            <span className="min-w-0 truncate">
              <Bone>owner/repository</Bone>
            </span>
          </div>
        </div>
      </div>
    </Card>
  );
}
