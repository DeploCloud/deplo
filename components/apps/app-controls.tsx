"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import { useRouter } from "@/lib/nav";
import {
  MoreHorizontal,
  Play,
  Square,
  RefreshCw,
  ExternalLink,
  GitBranch,
  Settings,
  ArrowLeftRight,
  Trash2,
  Pencil,
  ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { DeleteWithArtifacts } from "@/components/shared/delete-with-artifacts";
import { TransferTeamDialog } from "@/components/apps/settings/transfer-team-dialog";
import { SecurityUpdatesDialog } from "@/components/security-updates/security-updates-dialog";
import { gqlAction } from "@/lib/graphql-client";
import { useAppLifecycle } from "@/components/apps/app-lifecycle";
import {
  AppRollbackMenuItem,
  RollbackDialog,
  type RollbackTarget,
} from "@/components/apps/rollback-deployment";
import { useAppRename } from "@/components/apps/app-title";
import {
  useAppCan,
  useAppReadOnly,
  useNeedsCapability,
} from "@/components/apps/app-capabilities";
import type { AppStatus } from "@/lib/types/app";
import type { Capability } from "@/lib/types/identity";
import { Spinner } from "@/components/ui/spinner";

export function AppControls({
  appId,
  slug,
  name,
  status: serverStatus,
  productionUrl,
  repoUrl,
  showLifecycle,
  rollback,
}: {
  appId: string;
  slug: string;
  name: string;
  status: AppStatus;
  productionUrl: string | null;
  repoUrl: string | null;
  showLifecycle: boolean;
  // Set for an App the header rolls back; the menu carries it below md.
  rollback?: RollbackTarget;
}) {
  const t = useTranslations("app.controls");
  const ta = useTranslations("overview.appCard");
  const needsCapability = useNeedsCapability();
  const router = useRouter();
  const [rollbackOpen, setRollbackOpen] = React.useState(false);
  // The header's Start, Stop and Reload hide below md, so the menu takes them there.
  const phoneOnly = showLifecycle ? undefined : "md:hidden";
  const [transferOpen, setTransferOpen] = React.useState(false);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const rename = useAppRename();
  const [securityOpen, setSecurityOpen] = React.useState(false);
  const { state, pending, canControl, start, stop, reload } = useAppLifecycle(
    appId,
    serverStatus,
  );
  const canMove = useAppCan("move_apps");
  const canDelete = useAppCan("delete_apps");
  const canConfigure = useAppCan("configure_apps");
  const canIgnore = useAppCan("ignore_security_updates");
  // A suspended App keeps only what reads: visit, repository, security, settings.
  const readOnly = useAppReadOnly();

  const tip = (cap: Capability, can: boolean, text: string) =>
    can ? text : needsCapability(cap);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label={t("menu")}
            disabled={pending}
          >
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          {rollback !== undefined && !readOnly && (
            <>
              <AppRollbackMenuItem
                slug={slug}
                target={rollback}
                onOpen={() => setRollbackOpen(true)}
              />
              <DropdownMenuSeparator className="md:hidden" />
            </>
          )}
          {!readOnly && (
            <>
              <SimpleTooltip
                content={tip("configure_apps", canConfigure, ta("renameTip"))}
                side="left"
              >
                <DropdownMenuItem
                  onSelect={rename.start}
                  disabled={!canConfigure}
                >
                  <Pencil className="size-4" />
                  {ta("rename")}
                </DropdownMenuItem>
              </SimpleTooltip>
              <DropdownMenuSeparator />
            </>
          )}
          {state === "never-deployed" || readOnly ? null : (
            <>
              {state === "restoring" ? (
                <SimpleTooltip content={ta("restoringTip")} side="left">
                  <DropdownMenuItem className={phoneOnly} disabled>
                    <Spinner className="size-4" />
                    {ta("restoring")}
                  </DropdownMenuItem>
                </SimpleTooltip>
              ) : state === "starting" || state === "stopping" ? (
                <SimpleTooltip
                  content={ta(
                    state === "starting" ? "startingTip" : "stoppingTip",
                  )}
                  side="left"
                >
                  <DropdownMenuItem className={phoneOnly} disabled>
                    <Spinner className="size-4" />
                    {ta(state === "starting" ? "starting" : "stopping")}
                  </DropdownMenuItem>
                </SimpleTooltip>
              ) : state === "stopped" ? (
                <SimpleTooltip
                  content={tip("control_apps", canControl, ta("startTip"))}
                  side="left"
                >
                  <DropdownMenuItem
                    className={phoneOnly}
                    onSelect={start}
                    disabled={!canControl}
                  >
                    <Play className="size-4" />
                    {ta("start")}
                  </DropdownMenuItem>
                </SimpleTooltip>
              ) : (
                <SimpleTooltip
                  content={tip("control_apps", canControl, ta("stopTip"))}
                  side="left"
                >
                  <DropdownMenuItem
                    className={phoneOnly}
                    onSelect={stop}
                    disabled={!canControl}
                  >
                    <Square className="size-4" />
                    {ta("stop")}
                  </DropdownMenuItem>
                </SimpleTooltip>
              )}
              <SimpleTooltip
                content={tip("control_apps", canControl, ta("reloadTip"))}
                side="left"
              >
                <DropdownMenuItem
                  className={phoneOnly}
                  onSelect={reload}
                  disabled={!canControl || state === "restoring"}
                >
                  <RefreshCw className="size-4" />
                  {ta("reload")}
                </DropdownMenuItem>
              </SimpleTooltip>
              <DropdownMenuSeparator className={phoneOnly} />
            </>
          )}

          {productionUrl && (
            <SimpleTooltip content={t("visitTip")} side="left">
              <DropdownMenuItem asChild>
                <a href={productionUrl} target="_blank" rel="noreferrer">
                  <ExternalLink className="size-4" />
                  {t("visit")}
                </a>
              </DropdownMenuItem>
            </SimpleTooltip>
          )}
          {repoUrl && (
            <SimpleTooltip content={t("repoTip")} side="left">
              <DropdownMenuItem asChild>
                <a href={repoUrl} target="_blank" rel="noreferrer">
                  <GitBranch className="size-4" />
                  {t("repo")}
                </a>
              </DropdownMenuItem>
            </SimpleTooltip>
          )}
          <SimpleTooltip content={t("securityTip")} side="left">
            <DropdownMenuItem onSelect={() => setSecurityOpen(true)}>
              <ShieldCheck className="size-4" />
              {t("security")}
            </DropdownMenuItem>
          </SimpleTooltip>
          {!readOnly && (
            <SimpleTooltip
              content={tip("move_apps", canMove, t("transferTip"))}
              side="left"
            >
              <DropdownMenuItem
                onSelect={() => setTransferOpen(true)}
                disabled={!canMove}
              >
                <ArrowLeftRight className="size-4" />
                {t("transfer")}
              </DropdownMenuItem>
            </SimpleTooltip>
          )}

          <SimpleTooltip content={ta("settingsTip")} side="left">
            <DropdownMenuItem asChild>
              <Link href={`/apps/${slug}/settings`} className="cursor-pointer">
                <Settings className="size-4" />
                {ta("settings")}
              </Link>
            </DropdownMenuItem>
          </SimpleTooltip>
          {!readOnly && (
            <>
              <DropdownMenuSeparator />
              <SimpleTooltip
                content={tip("delete_apps", canDelete, ta("deleteTip"))}
                side="left"
              >
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() => setDeleteOpen(true)}
                  disabled={!canDelete}
                >
                  <Trash2 className="size-4" />
                  {ta("deleteConfirm")}
                </DropdownMenuItem>
              </SimpleTooltip>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {rollback && (
        <RollbackDialog
          open={rollbackOpen}
          onOpenChange={setRollbackOpen}
          id={rollback.id}
          appSlug={slug}
          commitSha={rollback.commitSha}
          commitMessage={rollback.commitMessage}
          rebuild={rollback.rebuild}
        />
      )}
      <SecurityUpdatesDialog
        open={securityOpen}
        onOpenChange={setSecurityOpen}
        appId={appId}
        name={name}
        canIgnore={canIgnore}
      />
      <TransferTeamDialog
        open={transferOpen}
        onOpenChange={setTransferOpen}
        appId={appId}
        appName={name}
      />
      <DeleteWithArtifacts
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        targetName={name}
        title={ta("deleteTitle")}
        description={ta.rich("deleteBody", {
          name,
          strong: (c) => <strong>{c}</strong>,
        })}
        consequence={ta("deleteConsequence")}
        confirmLabel={ta("deleteConfirm")}
        successMessage={ta("deleted")}
        deleteMutation={() =>
          gqlAction(`mutation($id: ID!) { deleteApp(id: $id) }`, {
            id: appId,
          })
        }
        onDeleted={() => router.push("/")}
      />
    </>
  );
}
