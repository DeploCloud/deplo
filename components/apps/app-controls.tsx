"use client";

import * as React from "react";
import Link from "@/components/ui/link";
import { useRouter } from "@/lib/nav";
import {
  MoreHorizontal,
  Play,
  Square,
  RefreshCw,
  Loader2,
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
import { needsCapability, useAppCan } from "@/components/apps/app-capabilities";
import type { AppStatus } from "@/lib/types/app";
import type { Capability } from "@/lib/types/identity";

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

  const tip = (cap: Capability, can: boolean, text: string) =>
    can ? text : needsCapability(cap);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="App actions"
            disabled={pending}
          >
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          {rollback !== undefined && (
            <>
              <AppRollbackMenuItem
                slug={slug}
                target={rollback}
                onOpen={() => setRollbackOpen(true)}
              />
              <DropdownMenuSeparator className="md:hidden" />
            </>
          )}
          <SimpleTooltip
            content={tip(
              "configure_apps",
              canConfigure,
              "Change this app's name",
            )}
            side="left"
          >
            <DropdownMenuItem onSelect={rename.start} disabled={!canConfigure}>
              <Pencil className="size-4" />
              Rename
            </DropdownMenuItem>
          </SimpleTooltip>
          <DropdownMenuSeparator />
          {state === "never-deployed" ? null : (
            <>
              {state === "restoring" ? (
                <SimpleTooltip
                  content="A backup is being restored into this app"
                  side="left"
                >
                  <DropdownMenuItem className={phoneOnly} disabled>
                    <Loader2 className="size-4 animate-spin" />
                    Restoring
                  </DropdownMenuItem>
                </SimpleTooltip>
              ) : state === "starting" || state === "stopping" ? (
                <SimpleTooltip
                  content={`The container is currently ${state}`}
                  side="left"
                >
                  <DropdownMenuItem className={phoneOnly} disabled>
                    <Loader2 className="size-4 animate-spin" />
                    {state === "starting" ? "Starting" : "Stopping"}
                  </DropdownMenuItem>
                </SimpleTooltip>
              ) : state === "stopped" ? (
                <SimpleTooltip
                  content={tip(
                    "control_apps",
                    canControl,
                    "Start this app's stopped container",
                  )}
                  side="left"
                >
                  <DropdownMenuItem
                    className={phoneOnly}
                    onSelect={start}
                    disabled={!canControl}
                  >
                    <Play className="size-4" />
                    Start
                  </DropdownMenuItem>
                </SimpleTooltip>
              ) : (
                <SimpleTooltip
                  content={tip(
                    "control_apps",
                    canControl,
                    "Stop this app's running container",
                  )}
                  side="left"
                >
                  <DropdownMenuItem
                    className={phoneOnly}
                    onSelect={stop}
                    disabled={!canControl}
                  >
                    <Square className="size-4" />
                    Stop
                  </DropdownMenuItem>
                </SimpleTooltip>
              )}
              <SimpleTooltip
                content={tip(
                  "control_apps",
                  canControl,
                  "Re-apply domains and basic auth to the running container, no rebuild",
                )}
                side="left"
              >
                <DropdownMenuItem
                  className={phoneOnly}
                  onSelect={reload}
                  disabled={!canControl || state === "restoring"}
                >
                  <RefreshCw className="size-4" />
                  Reload
                </DropdownMenuItem>
              </SimpleTooltip>
              <DropdownMenuSeparator className={phoneOnly} />
            </>
          )}

          {productionUrl && (
            <SimpleTooltip content="Open the live app in a new tab" side="left">
              <DropdownMenuItem asChild>
                <a href={productionUrl} target="_blank" rel="noreferrer">
                  <ExternalLink className="size-4" />
                  Visit
                </a>
              </DropdownMenuItem>
            </SimpleTooltip>
          )}
          {repoUrl && (
            <SimpleTooltip
              content="Open the repository this app deploys from"
              side="left"
            >
              <DropdownMenuItem asChild>
                <a href={repoUrl} target="_blank" rel="noreferrer">
                  <GitBranch className="size-4" />
                  Open repository
                </a>
              </DropdownMenuItem>
            </SimpleTooltip>
          )}
          <SimpleTooltip
            content="Known security flaws in what this app runs"
            side="left"
          >
            <DropdownMenuItem onSelect={() => setSecurityOpen(true)}>
              <ShieldCheck className="size-4" />
              Security updates
            </DropdownMenuItem>
          </SimpleTooltip>
          <SimpleTooltip
            content={tip(
              "move_apps",
              canMove,
              "Hand this app, and everything it owns, to another team",
            )}
            side="left"
          >
            <DropdownMenuItem
              onSelect={() => setTransferOpen(true)}
              disabled={!canMove}
            >
              <ArrowLeftRight className="size-4" />
              Transfer to another team
            </DropdownMenuItem>
          </SimpleTooltip>

          <SimpleTooltip content="Open this app's settings" side="left">
            <DropdownMenuItem asChild>
              <Link href={`/apps/${slug}/settings`} className="cursor-pointer">
                <Settings className="size-4" />
                Settings
              </Link>
            </DropdownMenuItem>
          </SimpleTooltip>
          <DropdownMenuSeparator />
          <SimpleTooltip
            content={tip(
              "delete_apps",
              canDelete,
              "Permanently delete this app and its deployments",
            )}
            side="left"
          >
            <DropdownMenuItem
              variant="destructive"
              onSelect={() => setDeleteOpen(true)}
              disabled={!canDelete}
            >
              <Trash2 className="size-4" />
              Delete app
            </DropdownMenuItem>
          </SimpleTooltip>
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
        title="Delete app?"
        description={
          <>
            Deleting <strong>{name}</strong> removes it for good.
          </>
        }
        consequence="Its data, every copy a server set aside of it, deployments, domains, variables and every backup it has stored go with it."
        confirmLabel="Delete app"
        successMessage="App deleted"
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
