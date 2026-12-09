"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import {
  MoreHorizontal,
  GitBranch,
  RotateCw,
  Rocket,
  Settings,
  Trash2,
  Activity,
  Play,
  Square,
  RefreshCw,
  FolderInput,
  Boxes,
  TriangleAlert,
  Pencil,
} from "lucide-react";
import { GitHubIcon } from "@/components/shared/brand-icons";
import { describeAppSource } from "@/components/apps/app-source";
import { Card } from "@/components/ui/card";
import { Bone } from "@/components/ui/skeleton";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { MenuSubTooltip, SimpleTooltip } from "@/components/ui/tooltip";
import { AppLogo } from "@/components/shared/project-logo";
import { AppStatusIndicator } from "@/components/apps/app-status-dot/status-renderer";
import type { OverviewAppStateView } from "./apps-grid/overview-state";
import {
  RenameInput,
  useInlineRename,
} from "@/components/shared/inline-rename";
import { RENAME_APP } from "@/components/apps/app-title";
import { DeleteWithArtifacts } from "@/components/shared/delete-with-artifacts";
import { usesComposeStack, cn, repoCredentialMissing } from "@/lib/utils";
import { gqlAction } from "@/lib/graphql-client";
import type { AppSummary } from "@/lib/data/apps/summary";
import type { Capability } from "@/lib/types/identity";
import { SecurityShield } from "@/components/security-updates/security-shield";
import { useAction } from "@/lib/use-graphql";
import { useFormats } from "@/lib/i18n/format";
import { Spinner } from "@/components/ui/spinner";
import { HOVER_REVEAL } from "@/components/motion/hover-reveal";
import { Pulse } from "@/components/motion/pulse";

type MenuKit = {
  Item: React.ElementType;
  Sub: React.ElementType;
  SubTrigger: React.ElementType;
  SubContent: React.ElementType;
  Separator: React.ElementType;
};

const DROPDOWN_KIT: MenuKit = {
  Item: DropdownMenuItem,
  Sub: DropdownMenuSub,
  SubTrigger: DropdownMenuSubTrigger,
  SubContent: DropdownMenuSubContent,
  Separator: DropdownMenuSeparator,
};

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
  const statusLabel = neverDeployed
    ? t("notDeployed")
    : status === "idle"
      ? t("idle")
      : status === "active"
        ? t("active")
        : status.charAt(0).toUpperCase() + status.slice(1);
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
  folders?: { id: string; name: string }[];
  canMoveApps?: boolean;
  environments?: { id: string; name: string }[];
  onDeleted?: () => void;
  onMoved?: () => void;
  onMoveFailed?: () => void;
}) {
  const t = useTranslations("overview.appCard");
  const router = useRouter();
  const [pending, startAction] = useAction();
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const rename = useInlineRename(
    project.id,
    project.name,
    RENAME_APP,
    t("renamed"),
  );
  const dep = project.latestDeployment;
  const caps = project.capabilities;
  const can = (c: Capability) => !caps || caps.includes(c);
  const sourceWords = useTranslations("newApp.appSource");
  const ts = useTranslations("shared");
  const f = useFormats();
  const nonGit = project.repo ? null : describeAppSource(project, sourceWords);

  const { status, neverDeployed } = cardStatus(project, liveState);
  const stopped = status === "idle";
  const transition =
    status === "starting" || status === "stopping" ? status : null;
  const restoring = status === "restoring";

  const href = `/apps/${project.slug}`;

  function redeploy() {
    startAction(async () => {
      const res = await gqlAction<
        { redeploy: { id: string | null } | null },
        { id: string | null } | null
      >(
        `mutation($appId: ID!) { redeploy(id: $appId) { id } }`,
        { appId: project.id },
        (d) => d.redeploy,
      );
      if (res.ok) {
        toast.success(
          t(neverDeployed ? "deploying" : "redeploying", {
            name: project.name,
          }),
        );
        if (res.data?.id) {
          router.push(`/apps/${project.slug}/deployments/${res.data.id}`);
        } else {
          router.refresh();
        }
      } else toast.error(res.error);
    });
  }

  function act(mutation: string, success: string) {
    startAction(async () => {
      const res = await gqlAction(mutation, { id: project.id });
      if (res.ok) {
        toast.success(success);
        router.refresh();
      } else toast.error(res.error);
    });
  }

  function reload() {
    startAction(async () => {
      const res = await gqlAction<{ reloadApp: string | null }, string>(
        `mutation($id: ID!) { reloadApp(id: $id) }`,
        { id: project.id },
        (d) => d.reloadApp ?? "",
      );
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(
        res.data === "rerouted"
          ? t("reloaded")
          : res.data === "unchanged"
            ? t("upToDate")
            : t("savedForNextDeploy"),
      );
      router.refresh();
    });
  }

  function moveTo(folderId: string | null) {
    onMoved?.();
    startAction(async () => {
      const res = await gqlAction(
        `mutation($appId: ID!, $folderId: ID) { moveAppToFolder(id: $appId, folderId: $folderId) }`,
        { appId: project.id, folderId },
      );
      if (res.ok)
        toast.success(folderId ? t("movedToFolder") : t("movedOutOfFolder"));
      else {
        onMoveFailed?.();
        toast.error(res.error);
      }
      router.refresh();
    });
  }

  function moveToEnvironment(environmentId: string | null) {
    onMoved?.();
    startAction(async () => {
      const res = environmentId
        ? await gqlAction(
            `mutation($appId: ID!, $environmentId: ID!) { moveAppToEnvironment(id: $appId, environmentId: $environmentId) }`,
            { appId: project.id, environmentId },
          )
        : await gqlAction(
            `mutation($appId: ID!) { moveAppToProject(id: $appId) }`,
            { appId: project.id },
          );
      if (res.ok) {
        toast.success(
          environmentId ? t("movedToEnvironment") : t("movedOutOfProject"),
        );
      } else {
        onMoveFailed?.();
        toast.error(res.error);
      }
      router.refresh();
    });
  }

  const menu = (K: MenuKit) => (
    <>
      <SimpleTooltip content={t("renameTip")} side="left">
        <K.Item onSelect={rename.start} disabled={!can("configure_apps")}>
          <Pencil className="size-4" />
          {t("rename")}
        </K.Item>
      </SimpleTooltip>
      <K.Separator />
      {neverDeployed ? null : restoring ? (
        <SimpleTooltip content={t("restoringTip")} side="left">
          <K.Item disabled>
            <Spinner className="size-4" />
            {t("restoring")}
          </K.Item>
        </SimpleTooltip>
      ) : transition ? (
        <SimpleTooltip content={t(`${transition}Tip`)} side="left">
          <K.Item disabled>
            <Spinner className="size-4" />
            {t(transition)}
          </K.Item>
        </SimpleTooltip>
      ) : stopped ? (
        <SimpleTooltip content={t("startTip")} side="left">
          <K.Item
            onSelect={() =>
              act(
                `mutation($id: ID!) { startApp(id: $id) { id } }`,
                t("started"),
              )
            }
            disabled={!can("control_apps")}
          >
            <Play className="size-4" />
            {t("start")}
          </K.Item>
        </SimpleTooltip>
      ) : (
        <SimpleTooltip content={t("stopTip")} side="left">
          <K.Item
            onSelect={() =>
              act(
                `mutation($id: ID!) { stopApp(id: $id) { id } }`,
                t("stopped"),
              )
            }
            disabled={!can("control_apps")}
          >
            <Square className="size-4" />
            {t("stop")}
          </K.Item>
        </SimpleTooltip>
      )}
      {!neverDeployed && (
        <SimpleTooltip content={t("reloadTip")} side="left">
          <K.Item onSelect={reload} disabled={!can("control_apps")}>
            <RefreshCw className="size-4" />
            {t("reload")}
          </K.Item>
        </SimpleTooltip>
      )}
      <SimpleTooltip
        content={neverDeployed ? t("deployTip") : t("redeployTip")}
        side="left"
      >
        <K.Item onSelect={redeploy} disabled={pending || !can("deploy_apps")}>
          {neverDeployed ? (
            <Rocket className="size-4" />
          ) : (
            <RotateCw className="size-4" />
          )}
          {neverDeployed ? t("deploy") : t("redeploy")}
        </K.Item>
      </SimpleTooltip>
      <K.Separator />
      <SimpleTooltip content={t("viewDeploymentsTip")} side="left">
        <K.Item asChild>
          <Link href={href} className="cursor-pointer">
            <Activity className="size-4" />
            {t("viewDeployments")}
          </Link>
        </K.Item>
      </SimpleTooltip>
      <SimpleTooltip content={t("settingsTip")} side="left">
        <K.Item asChild>
          <Link href={`${href}/settings`} className="cursor-pointer">
            <Settings className="size-4" />
            {t("settings")}
          </Link>
        </K.Item>
      </SimpleTooltip>
      {canMoveApps && folders && folders.length > 0 && (
        <MenuSubTooltip
          Sub={K.Sub}
          SubTrigger={K.SubTrigger}
          SubContent={K.SubContent}
          content={t("moveToFolderTip")}
          subContentClassName="max-h-72 overflow-y-auto"
          trigger={
            <>
              <FolderInput className="size-4" />
              {t("moveToFolder")}
            </>
          }
        >
          {project.folderId && (
            <>
              <SimpleTooltip content={t("ungroupedTip")} side="left">
                <K.Item
                  onSelect={() => moveTo(null)}
                  disabled={!can("move_apps")}
                >
                  {t("ungrouped")}
                </K.Item>
              </SimpleTooltip>
              <K.Separator />
            </>
          )}
          {folders.map((f) => (
            <SimpleTooltip
              key={f.id}
              content={t("moveInto", { name: f.name })}
              side="left"
            >
              <K.Item
                onSelect={() => moveTo(f.id)}
                disabled={!can("move_apps") || f.id === project.folderId}
              >
                {f.name}
              </K.Item>
            </SimpleTooltip>
          ))}
        </MenuSubTooltip>
      )}
      {environments && environments.length > 0 && (
        <MenuSubTooltip
          Sub={K.Sub}
          SubTrigger={K.SubTrigger}
          SubContent={K.SubContent}
          content={t("moveToEnvironmentTip")}
          subContentClassName="max-h-72 overflow-y-auto"
          trigger={
            <>
              <Boxes className="size-4" />
              {t("moveToEnvironment")}
            </>
          }
        >
          {environments.map((e) => (
            <SimpleTooltip
              key={e.id}
              content={t("moveTo", { name: e.name })}
              side="left"
            >
              <K.Item
                onSelect={() => moveToEnvironment(e.id)}
                disabled={!can("move_apps") || e.id === project.environmentId}
              >
                {e.name}
              </K.Item>
            </SimpleTooltip>
          ))}
          {project.projectId && (
            <>
              <K.Separator />
              <SimpleTooltip content={t("outOfProjectTip")} side="left">
                <K.Item
                  onSelect={() => moveToEnvironment(null)}
                  disabled={!can("move_apps")}
                >
                  {t("outOfProject")}
                </K.Item>
              </SimpleTooltip>
            </>
          )}
        </MenuSubTooltip>
      )}
      <K.Separator />
      <SimpleTooltip content={t("deleteTip")} side="left">
        <K.Item
          variant="destructive"
          onSelect={() => setConfirmOpen(true)}
          disabled={!can("delete_apps")}
        >
          <Trash2 className="size-4" />
          {t("delete")}
        </K.Item>
      </SimpleTooltip>
    </>
  );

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
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={t("menu")}>
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            {menu(DROPDOWN_KIT)}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );

  const confirm = (
    <>
      <DeleteWithArtifacts
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        targetName={project.name}
        title={t("deleteTitle")}
        description={t.rich("deleteBody", {
          name: project.name,
          strong: (c) => <strong>{c}</strong>,
        })}
        consequence={t("deleteConsequence")}
        confirmLabel={t("deleteConfirm")}
        successMessage={t("deleted")}
        deleteMutation={() =>
          gqlAction(`mutation($id: ID!) { deleteApp(id: $id) }`, {
            id: project.id,
          })
        }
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
    <span className="block truncate font-medium">{rename.name}</span>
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
      {usesComposeStack(project) ? t("composeApp") : t("application")}
    </p>
  );

  const identity = project.repo ? (
    <>
      <GitHubIcon className="size-3.5 shrink-0" />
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
              <span className="whitespace-nowrap">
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
                  {dep.commitMessage}
                </span>
              </div>
              <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                <span className="shrink-0">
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
