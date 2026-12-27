"use client";

import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import {
  MoreHorizontal,
  RotateCw,
  Rocket,
  Settings,
  Trash2,
  Activity,
  Play,
  Square,
  RefreshCw,
  FolderInput,
  FolderOutput,
  Boxes,
  Pencil,
} from "lucide-react";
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
import { Spinner } from "@/components/ui/spinner";
import { gqlAction } from "@/lib/graphql-client";
import { useAction } from "@/lib/use-graphql";
import type { AppSummary } from "@/lib/data/apps/summary";
import { GroupIcon } from "./group-icon";
import type { FolderRef, ProjectRef } from "./apps-grid/grid-contract";
import type { AppStatus } from "@/lib/types/app";
import type { Capability } from "@/lib/types/identity";

/** The "..." menu on an App card: start/stop, deploy, open, move and delete. */
export function AppCardMenu({
  project,
  status,
  neverDeployed,
  folders = [],
  projects = [],
  canMoveApps,
  environments,
  onRename,
  onDelete,
  onMoved,
  onMoveFailed,
}: {
  project: AppSummary;
  status: AppStatus;
  neverDeployed: boolean;
  folders?: FolderRef[];
  projects?: ProjectRef[];
  canMoveApps: boolean;
  environments?: { id: string; name: string }[];
  onRename: () => void;
  onDelete: () => void;
  onMoved?: () => void;
  onMoveFailed?: () => void;
}) {
  const t = useTranslations("overview.appCard");
  const tm = useTranslations("overview.moves");
  const router = useRouter();
  const [pending, startAction] = useAction();
  const caps = project.capabilities;
  const can = (c: Capability) => !caps || caps.includes(c);
  const stopped = status === "idle";
  const transition =
    status === "starting" || status === "stopping" ? status : null;
  const restoring = status === "restoring";
  const href = `/apps/${project.slug}`;
  // DEP-279: a suspended App, or one in a suspended team, keeps only the links.
  const readOnly = project.readOnly === true;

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

  function moveToProject(projectId: string) {
    onMoved?.();
    startAction(async () => {
      const res = await gqlAction(
        `mutation($appId: ID!, $projectId: ID) { moveAppToProject(id: $appId, projectId: $projectId) }`,
        { appId: project.id, projectId },
      );
      if (res.ok) toast.success(tm("intoProject"));
      else {
        onMoveFailed?.();
        toast.error(res.error);
      }
      router.refresh();
    });
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={t("menu")}>
          <MoreHorizontal className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        {!readOnly && (
          <>
            <SimpleTooltip content={t("renameTip")} side="left">
              <DropdownMenuItem
                onSelect={onRename}
                disabled={!can("configure_apps")}
              >
                <Pencil className="size-4" />
                {t("rename")}
              </DropdownMenuItem>
            </SimpleTooltip>
            <DropdownMenuSeparator />
          </>
        )}
        {neverDeployed || readOnly ? null : restoring ? (
          <SimpleTooltip content={t("restoringTip")} side="left">
            <DropdownMenuItem disabled>
              <Spinner className="size-4" />
              {t("restoring")}
            </DropdownMenuItem>
          </SimpleTooltip>
        ) : transition ? (
          <SimpleTooltip content={t(`${transition}Tip`)} side="left">
            <DropdownMenuItem disabled>
              <Spinner className="size-4" />
              {t(transition)}
            </DropdownMenuItem>
          </SimpleTooltip>
        ) : stopped ? (
          <SimpleTooltip content={t("startTip")} side="left">
            <DropdownMenuItem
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
            </DropdownMenuItem>
          </SimpleTooltip>
        ) : (
          <SimpleTooltip content={t("stopTip")} side="left">
            <DropdownMenuItem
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
            </DropdownMenuItem>
          </SimpleTooltip>
        )}
        {!neverDeployed && !readOnly && (
          <SimpleTooltip content={t("reloadTip")} side="left">
            <DropdownMenuItem onSelect={reload} disabled={!can("control_apps")}>
              <RefreshCw className="size-4" />
              {t("reload")}
            </DropdownMenuItem>
          </SimpleTooltip>
        )}
        {!readOnly && (
          <>
            <SimpleTooltip
              content={neverDeployed ? t("deployTip") : t("redeployTip")}
              side="left"
            >
              <DropdownMenuItem
                onSelect={redeploy}
                disabled={pending || !can("deploy_apps")}
              >
                {neverDeployed ? (
                  <Rocket className="size-4" />
                ) : (
                  <RotateCw className="size-4" />
                )}
                {neverDeployed ? t("deploy") : t("redeploy")}
              </DropdownMenuItem>
            </SimpleTooltip>
            <DropdownMenuSeparator />
          </>
        )}
        <SimpleTooltip content={t("viewDeploymentsTip")} side="left">
          <DropdownMenuItem asChild>
            <Link href={href} className="cursor-pointer">
              <Activity className="size-4" />
              {t("viewDeployments")}
            </Link>
          </DropdownMenuItem>
        </SimpleTooltip>
        <SimpleTooltip content={t("settingsTip")} side="left">
          <DropdownMenuItem asChild>
            <Link href={`${href}/settings`} className="cursor-pointer">
              <Settings className="size-4" />
              {t("settings")}
            </Link>
          </DropdownMenuItem>
        </SimpleTooltip>
        {canMoveApps && !readOnly && folders.length + projects.length > 0 && (
          <MenuSubTooltip
            Sub={DropdownMenuSub}
            SubTrigger={DropdownMenuSubTrigger}
            SubContent={DropdownMenuSubContent}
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
                  <DropdownMenuItem
                    onSelect={() => moveTo(null)}
                    disabled={!can("move_apps")}
                  >
                    <FolderOutput className="size-4" />
                    {t("ungrouped")}
                  </DropdownMenuItem>
                </SimpleTooltip>
                <DropdownMenuSeparator />
              </>
            )}
            {projects.map((p) => (
              <SimpleTooltip
                key={p.id}
                content={t("moveInto", { name: p.name })}
                side="left"
              >
                <DropdownMenuItem
                  onSelect={() => moveToProject(p.id)}
                  disabled={!can("move_apps") || p.id === project.projectId}
                >
                  <GroupIcon color={p.color} />
                  {p.name}
                </DropdownMenuItem>
              </SimpleTooltip>
            ))}
            {folders.map((f) => (
              <SimpleTooltip
                key={f.id}
                content={t("moveInto", { name: f.name })}
                side="left"
              >
                <DropdownMenuItem
                  onSelect={() => moveTo(f.id)}
                  disabled={!can("move_apps") || f.id === project.folderId}
                >
                  <GroupIcon color={f.color} />
                  {f.name}
                </DropdownMenuItem>
              </SimpleTooltip>
            ))}
          </MenuSubTooltip>
        )}
        {!readOnly && environments && environments.length > 0 && (
          <MenuSubTooltip
            Sub={DropdownMenuSub}
            SubTrigger={DropdownMenuSubTrigger}
            SubContent={DropdownMenuSubContent}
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
                <DropdownMenuItem
                  onSelect={() => moveToEnvironment(e.id)}
                  disabled={!can("move_apps") || e.id === project.environmentId}
                >
                  {e.name}
                </DropdownMenuItem>
              </SimpleTooltip>
            ))}
            {project.projectId && (
              <>
                <DropdownMenuSeparator />
                <SimpleTooltip content={t("outOfProjectTip")} side="left">
                  <DropdownMenuItem
                    onSelect={() => moveToEnvironment(null)}
                    disabled={!can("move_apps")}
                  >
                    {t("outOfProject")}
                  </DropdownMenuItem>
                </SimpleTooltip>
              </>
            )}
          </MenuSubTooltip>
        )}
        {!readOnly && (
          <>
            <DropdownMenuSeparator />
            <SimpleTooltip content={t("deleteTip")} side="left">
              <DropdownMenuItem
                variant="destructive"
                onSelect={onDelete}
                disabled={!can("delete_apps")}
              >
                <Trash2 className="size-4" />
                {t("delete")}
              </DropdownMenuItem>
            </SimpleTooltip>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
