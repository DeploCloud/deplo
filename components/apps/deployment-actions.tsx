"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import {
  MoreHorizontal,
  ExternalLink,
  Logs,
  RotateCw,
  RotateCcwClock,
  GitPullRequest,
  Ban,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { SimpleTooltip } from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { RowActionItem } from "@/components/shared/row-actions";
import { RollbackDialog } from "@/components/apps/rollback-deployment";
import { useAppReadOnly } from "@/components/apps/app-capabilities";
import { gqlAction } from "@/lib/graphql-client";
import type { DeploymentStatus } from "@/lib/types/deployment";
import { useAction } from "@/lib/use-graphql";

export function DeploymentActions({
  id,
  appId,
  appSlug,
  url,
  status,
  pullRequestUrl,
  isPreview = false,
  previewId = null,
  canDelete = false,
  canDeploy = false,
  canRollback = false,
  canRollbackApps = false,
  rollbackRebuilds = false,
  commitSha = "",
  commitMessage = "",
  appReadOnly = false,
  onRemoved,
  onRestored,
}: {
  id: string;
  appId: string;
  appSlug: string;
  url: string;
  status: DeploymentStatus;
  pullRequestUrl?: string | null;
  isPreview?: boolean;
  previewId?: string | null;
  canDelete?: boolean;
  canDeploy?: boolean;
  canRollback?: boolean;
  canRollbackApps?: boolean;
  rollbackRebuilds?: boolean;
  commitSha?: string;
  commitMessage?: string;
  // Its App or team is suspended: only the links stay. Inside the App's pages its context says so.
  appReadOnly?: boolean;
  onRemoved?: () => void;
  onRestored?: () => void;
}) {
  const t = useTranslations("deployments.actions");
  const router = useRouter();
  const [pending, startAction] = useAction();
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [rollbackOpen, setRollbackOpen] = React.useState(false);
  const readOnly = useAppReadOnly() || appReadOnly;

  const isBuilding = status === "building";
  const canCancel = isBuilding || status === "queued";
  const isTerminal = !canCancel;

  function redeploy() {
    startAction(async () => {
      const res = previewId
        ? await gqlAction<
            { redeployPreview: { latestDeploymentId: string | null } },
            string | null
          >(
            `mutation ($id: ID!) { redeployPreview(id: $id) { latestDeploymentId } }`,
            { id: previewId },
            (d) => d.redeployPreview.latestDeploymentId,
          )
        : await gqlAction<
            { redeploy: { id: string | null } | null },
            string | null
          >(
            `mutation ($appId: ID!, $deploymentId: ID) { redeploy(id: $appId, deploymentId: $deploymentId) { id } }`,
            { appId, deploymentId: id },
            (d) => d.redeploy?.id ?? null,
          );
      if (res.ok) {
        toast.success(t("redeployStarted"));
        if (res.data) {
          router.push(`/apps/${appSlug}/deployments/${res.data}`);
        } else {
          router.refresh();
        }
      } else toast.error(res.error);
    });
  }

  function cancel() {
    startAction(async () => {
      const res = await gqlAction<{ cancelDeployment: boolean }, boolean>(
        `mutation ($id: ID!) { cancelDeployment(id: $id) }`,
        { id },
        (d) => d.cancelDeployment,
      );
      if (res.ok) {
        if (res.data)
          toast.success(isBuilding ? t("buildStopped") : t("canceled"));
        else toast.info(t("alreadyFinished"));
        router.refresh();
      } else toast.error(res.error);
    });
  }

  async function deleteThis() {
    onRemoved?.();
    const res = await gqlAction<{ deleteDeployments: number }, number>(
      `mutation ($ids: [ID!]!) { deleteDeployments(ids: $ids) }`,
      { ids: [id] },
      (d) => d.deleteDeployments,
    );
    if (!res.ok) onRestored?.();
    router.refresh();
    return res;
  }

  const detailHref = `/apps/${appSlug}/deployments/${id}`;
  return (
    <>
      <div className="flex items-center justify-end gap-0.5">
        <SimpleTooltip content={t("openTip")}>
          <Button
            variant="ghost"
            size="icon-sm"
            asChild
            className="max-md:hidden"
          >
            <Link href={detailHref} aria-label={t("open")}>
              <Logs className="size-4" />
            </Link>
          </Button>
        </SimpleTooltip>

        {url && (
          <SimpleTooltip content={t("visitTip")}>
            <Button
              variant="ghost"
              size="icon-sm"
              asChild
              className="max-md:hidden"
            >
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t("visit")}
              >
                <ExternalLink className="size-4" />
              </a>
            </Button>
          </SimpleTooltip>
        )}

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("menu")}
              disabled={pending}
            >
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            {/* Below md the two links beside the menu fold into it. */}
            <RowActionItem
              className="md:hidden"
              action={{
                label: t("open"),
                icon: Logs,
                href: detailHref,
              }}
            />
            {url && (
              <RowActionItem
                className="md:hidden"
                action={{
                  label: t("visit"),
                  icon: ExternalLink,
                  external: url,
                }}
              />
            )}
            {/* A preview whose pull request is gone has nothing left to rebuild. */}
            {(!isPreview || previewId) && !readOnly && (
              <DropdownMenuItem
                onClick={redeploy}
                disabled={pending || !canDeploy}
              >
                <RotateCw className="size-4" />
                {t("redeploy")}
              </DropdownMenuItem>
            )}
            {canRollback && !readOnly && (
              <DropdownMenuItem
                onSelect={() => setRollbackOpen(true)}
                disabled={pending || !canRollbackApps}
              >
                <RotateCcwClock className="size-4" />
                {t("rollback")}
              </DropdownMenuItem>
            )}
            {pullRequestUrl && (
              <DropdownMenuItem asChild>
                <a href={pullRequestUrl} target="_blank" rel="noreferrer">
                  <GitPullRequest className="size-4" />
                  {t("openPullRequest")}
                </a>
              </DropdownMenuItem>
            )}
            {canCancel && !readOnly && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onClick={cancel}
                  disabled={pending || !canDeploy}
                >
                  <Ban className="size-4" />
                  {isBuilding ? t("stopBuild") : t("cancel")}
                </DropdownMenuItem>
              </>
            )}
            {canDelete && isTerminal && !readOnly && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() => setDeleteOpen(true)}
                  disabled={pending}
                >
                  <Trash2 className="size-4" />
                  {t("delete")}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <RollbackDialog
        open={rollbackOpen}
        onOpenChange={setRollbackOpen}
        id={id}
        appSlug={appSlug}
        commitSha={commitSha}
        commitMessage={commitMessage}
        rebuild={rollbackRebuilds}
      />
      <ConfirmAction
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={t("deleteTitle")}
        description={t("deleteDescription")}
        confirmLabel={t("deleteConfirm")}
        successMessage={t("deleted")}
        optimistic
        onConfirm={deleteThis}
      />
    </>
  );
}
