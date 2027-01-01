"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import { useRouter, useTeamSlug } from "@/lib/nav";
import { withTeam } from "@/lib/team-path";
import { GitBranch, Hammer } from "lucide-react";
import { DeploymentCreator } from "@/components/apps/deployment-creator";
import { DeploymentTags } from "@/components/apps/deployment-tags";
import { SlotChips } from "@/components/extensions/slot-chips";
import { AppLogo } from "@/components/shared/project-logo";
import { Bone } from "@/components/ui/skeleton";
import { Checkbox } from "@/components/ui/checkbox";
import { TableCell, TableRow } from "@/components/ui/table";
import { StatusBadge } from "@/components/shared/status-badge";
import { CommitLink } from "@/components/apps/commit-link";
import { DeploymentActions } from "@/components/apps/deployment-actions";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { IN_PROGRESS } from "./deployment-status";
import type { CommitSignature, DeploymentStatus } from "@/lib/types/deployment";
import { useFormats } from "@/lib/i18n/format";

const ROW_NAV_EXEMPT =
  'a, button, input, label, select, textarea, [role="checkbox"], [role="menuitem"], [data-no-row-nav]';

export interface DeploymentRow {
  id: string;
  appId: string;
  appSlug: string;
  serviceName: string;
  appLogo?: string | null;
  serverId?: string | null;
  serverName?: string | null;
  buildServerName?: string | null;
  commitMessage: string;
  commitSha: string;
  commitUrl: string | null;
  commitSignature?: CommitSignature | null;
  pullRequestUrl?: string | null;
  prNumber?: number | null;
  previewId?: string | null;
  status: DeploymentStatus;
  branch: string;
  createdAt: string;
  creator: string;
  creatorUser?: {
    name: string;
    username: string;
    avatarColor: string;
    avatarUrl: string | null;
  } | null;
  creatorProvider?: string | null;
  creatorUrl?: string | null;
  url: string;
  canRollback?: boolean;
  rollbackRebuilds?: boolean;
  rollbackOf?: string | null;
  redeploy?: boolean;
  appMigrating?: boolean;
  appReadOnly?: boolean;
}

export function useOpenDeployment() {
  const router = useRouter();
  const team = useTeamSlug();
  return function openDeployment(
    d: DeploymentRow,
    e: React.MouseEvent<HTMLTableRowElement>,
  ) {
    if ((e.target as HTMLElement | null)?.closest(ROW_NAV_EXEMPT)) return;
    if (window.getSelection()?.toString()) return;
    const href = `/apps/${d.appSlug}/deployments/${d.id}`;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) {
      window.open(withTeam(href, team), "_blank", "noopener,noreferrer");
      return;
    }
    router.push(href);
  };
}

export function DeploymentTableRow({
  d,
  showApp,
  showServer,
  canManage,
  canDelete,
  canRollbackApps,
  running,
  checked,
  liveStatus,
  onOpen,
  onToggle,
  onRemoved,
  onRestored,
  loading = false,
}: {
  d: DeploymentRow;
  showApp: boolean;
  showServer: boolean;
  canManage: boolean;
  canDelete: boolean;
  canRollbackApps: boolean;
  /** The version its App runs, which stays. */
  running: boolean;
  checked: boolean;
  liveStatus: DeploymentStatus;
  onOpen: (d: DeploymentRow, e: React.MouseEvent<HTMLTableRowElement>) => void;
  onToggle: (checked: boolean) => void;
  onRemoved: () => void;
  onRestored: () => void;
  loading?: boolean;
}) {
  const t = useTranslations("deployments.row");
  const f = useFormats();
  const inProgress = IN_PROGRESS.has(d.status);
  return (
    <TableRow
      data-state={checked ? "selected" : undefined}
      // Below md a row is a two-line card: what and its status, then app, time and actions.
      className="cursor-pointer max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-3 max-md:gap-y-1.5 max-md:px-4 max-md:py-3 max-md:[&>td]:p-0"
      onClick={(e) => onOpen(d, e)}
      onAuxClick={(e) => {
        if (e.button === 1) onOpen(d, e);
      }}
    >
      {canDelete && (
        <TableCell data-no-row-nav className="max-md:hidden">
          <SimpleTooltip
            content={
              d.appMigrating
                ? t("migrating")
                : d.appReadOnly
                  ? t("suspended")
                  : inProgress
                    ? t("cancelFirst")
                    : running
                      ? t("running")
                      : t("select")
            }
          >
            <span className="flex w-fit">
              <Bone box loading={loading} className="rounded-sm">
                <Checkbox
                  checked={checked}
                  disabled={
                    inProgress || d.appMigrating || d.appReadOnly || running
                  }
                  onCheckedChange={(v) => onToggle(v === true)}
                  aria-label={t("selectLabel", { sha: d.commitSha })}
                />
              </Bone>
            </span>
          </SimpleTooltip>
        </TableCell>
      )}

      <TableCell className="max-md:order-1 max-md:w-[calc(100%-7rem)] max-md:max-w-none max-md:flex-none md:w-full md:max-w-0 md:min-w-48">
        <Link
          href={`/apps/${d.appSlug}/deployments/${d.id}`}
          className="block truncate font-medium text-foreground hover:underline focus-visible:underline"
        >
          <Bone loading={loading}>{d.commitMessage}</Bone>
        </Link>
        <span className="flex items-center gap-1.5">
          <Bone box loading={loading}>
            <CommitLink
              sha={d.commitSha}
              url={d.commitUrl}
              signature={d.commitSignature}
              className="font-mono text-xs text-muted-foreground"
            />
          </Bone>
          <DeploymentTags
            prNumber={d.prNumber}
            rollbackOf={d.rollbackOf}
            redeploy={d.redeploy}
          />
        </span>
      </TableCell>

      {showApp && (
        <TableCell className="max-md:order-3 max-md:min-w-0 max-md:flex-1 max-md:basis-[40%] max-md:text-sm md:max-w-44">
          <SimpleTooltip content={t("openLogs")}>
            <Link
              href={`/apps/${d.appSlug}/deployments/${d.id}`}
              className="flex cursor-pointer items-center gap-2 font-medium text-foreground hover:underline"
            >
              <Bone box loading={loading} className="shrink-0">
                <AppLogo logo={d.appLogo ?? null} size={20} />
              </Bone>
              <span className="truncate">
                <Bone loading={loading}>{d.serviceName}</Bone>
              </span>
            </Link>
          </SimpleTooltip>
        </TableCell>
      )}

      {showServer && (
        <TableCell className="max-xl:hidden">
          {d.serverName ? (
            <SimpleTooltip
              content={
                d.buildServerName
                  ? t("builtOn", { server: d.buildServerName })
                  : t("builtHere", { server: d.serverName })
              }
            >
              <span className="flex items-center gap-1.5 text-muted-foreground">
                {d.buildServerName && <Hammer className="size-3.5 shrink-0" />}
                <span className="truncate">
                  <Bone loading={loading}>{d.serverName}</Bone>
                </span>
              </span>
            </SimpleTooltip>
          ) : (
            <span className="text-muted-foreground">-</span>
          )}
        </TableCell>
      )}

      <TableCell className="max-md:order-2">
        <span className="flex items-center gap-1.5">
          <Bone box loading={loading}>
            <StatusBadge status={liveStatus} />
          </Bone>
          <SlotChips
            slot="deployment.badge"
            id={d.id}
            on={{ appId: d.appId, deploymentId: d.id }}
          />
        </span>
      </TableCell>

      <TableCell className="max-w-40 max-xl:hidden">
        {d.branch && (
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <GitBranch className="size-3.5 shrink-0" />
            <span className="truncate font-mono text-xs">
              <Bone loading={loading}>{d.branch}</Bone>
            </span>
          </span>
        )}
      </TableCell>

      <TableCell className="max-md:order-4 max-md:text-sm max-md:text-muted-foreground">
        <p
          className="whitespace-nowrap text-foreground max-md:text-muted-foreground"
          suppressHydrationWarning
        >
          <Bone loading={loading}>{f.timeAgo(d.createdAt)}</Bone>
        </p>
        <p className="flex items-center gap-1.5 truncate text-xs text-muted-foreground max-md:hidden">
          <span>{t("by")}</span>
          <Bone box loading={loading}>
            <DeploymentCreator
              creator={d.creator}
              creatorUser={d.creatorUser}
              creatorProvider={d.creatorProvider}
              creatorUrl={d.creatorUrl}
              size="xs"
            />
          </Bone>
        </p>
      </TableCell>

      <TableCell className="text-right max-md:order-5 max-md:ml-auto">
        <Bone box loading={loading} className="w-full">
          <DeploymentActions
            id={d.id}
            appId={d.appId}
            appSlug={d.appSlug}
            url={d.url}
            status={d.status}
            pullRequestUrl={d.pullRequestUrl}
            isPreview={d.prNumber != null}
            previewId={d.previewId}
            canDelete={canDelete && !d.appMigrating && !running}
            canDeploy={canManage && !d.appMigrating}
            canRollback={d.canRollback && !d.appMigrating}
            canRollbackApps={canRollbackApps}
            rollbackRebuilds={d.rollbackRebuilds}
            commitSha={d.commitSha}
            commitMessage={d.commitMessage}
            appReadOnly={d.appReadOnly}
            onRemoved={onRemoved}
            onRestored={onRestored}
          />
        </Bone>
      </TableCell>
    </TableRow>
  );
}
