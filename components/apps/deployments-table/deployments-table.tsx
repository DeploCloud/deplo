"use client";

import { FloatingBar } from "@/components/shared/floating-bar";
import * as React from "react";
import { useTranslations } from "next-intl";
import { useFlatPathname, useRouter, useSearchParams } from "@/lib/nav";
import { toast } from "sonner";
import { Trash2, CircleStop, X, MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Bone } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { useOptimisticRemove } from "@/components/shared/use-optimistic-remove";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { gqlAction } from "@/lib/graphql-client";
import {
  deploymentTitle,
  withRedeployMessages,
} from "@/lib/deploy/redeploy-message";
import { IN_PROGRESS, useLiveDeploymentStatuses } from "./deployment-status";
import { runningIds } from "./status-overlay";
import { SortableHead, useTableSort } from "@/components/ui/table-sort";
import {
  DeploymentTableRow,
  useOpenDeployment,
  type DeploymentRow,
} from "./deployment-row";
import { DeploymentFilterBar } from "./deployment-filter-bar";
import { PAGE_SIZE, useDeploymentFilters } from "./use-deployment-filters";

const DELETE_DEPLOYMENTS = `mutation ($ids: [ID!]!) { deleteDeployments(ids: $ids) }`;
const DELETE_ALL = `mutation ($appId: ID, $serverId: ID, $status: DeploymentStatus) { deleteAllDeployments(appId: $appId, serverId: $serverId, status: $status) }`;
const CANCEL_ALL = `mutation ($appId: ID, $serverId: ID, $status: DeploymentStatus) { cancelAllDeployments(appId: $appId, serverId: $serverId, status: $status) }`;
const CANCEL_ONE = `mutation ($id: ID!) { cancelDeployment(id: $id) }`;

const DEPLOYMENT_SORT = {
  deployment: (d: DeploymentRow) => d.commitMessage,
  app: (d: DeploymentRow) => d.serviceName,
  server: (d: DeploymentRow) => d.serverName ?? null,
  // The status ids sort in the same order as their English names.
  status: (d: DeploymentRow) => d.status,
  branch: (d: DeploymentRow) => d.branch || null,
  created: (d: DeploymentRow) => Date.parse(d.createdAt),
};

export function DeploymentsTable({
  deployments: rows,
  header,
  actions,
  showApp = false,
  showServer = false,
  scopeAppId,
  canManage,
  canDelete,
  canRollbackApps = false,
  loading = false,
  complete = true,
  capped = false,
}: {
  deployments: DeploymentRow[];
  header?: React.ReactNode;
  actions?: React.ReactNode;
  showApp?: boolean;
  showServer?: boolean;
  scopeAppId?: string;
  canManage: boolean;
  canDelete: boolean;
  canRollbackApps?: boolean;
  loading?: boolean;
  complete?: boolean;
  /** The list stops at its limit: older deployments exist that it does not carry. */
  capped?: boolean;
}) {
  const t = useTranslations("deployments.table");
  const tsel = useTranslations("shared.selection");
  const titles = useTranslations("deployments.titles");
  // Translated here, so search and sort read the title on screen.
  const deployments = React.useMemo(
    () =>
      withRedeployMessages(rows).map((d) => ({
        ...d,
        commitMessage: deploymentTitle(titles, d),
      })),
    [rows, titles],
  );
  const router = useRouter();
  const path = useFlatPathname();
  const search = useSearchParams();
  const [loadingAll, startLoadingAll] = React.useTransition();
  const loadAll = React.useCallback(() => {
    if (complete || loadingAll) return;
    const next = new URLSearchParams(search);
    next.set("all", "1");
    startLoadingAll(() => router.replace(`${path}?${next}`, { scroll: false }));
  }, [complete, loadingAll, search, path, router]);
  const [selected, setSelected] = React.useState<Set<string>>(() => new Set());
  const {
    visible: remaining,
    remove,
    restore,
  } = useOptimisticRemove(deployments, (d) => d.id);
  const [deleteSelectedOpen, setDeleteSelectedOpen] = React.useState(false);
  const [deleteAllOpen, setDeleteAllOpen] = React.useState(false);
  const [cancelAllOpen, setCancelAllOpen] = React.useState(false);

  const liveStatusOf = useLiveDeploymentStatuses(deployments);
  const filters = useDeploymentFilters({
    deployments,
    remaining,
    scopeAppId,
    showServer,
    complete,
    onNeedAll: loadAll,
  });
  const {
    visible,
    paged,
    hasMore,
    sentinelRef,
    hasFilter,
    hasClientNarrower,
    scopeText,
    sweepAppId,
    sweepServerId,
    sweepStatus,
  } = filters;
  const openDeployment = useOpenDeployment();
  // Sorted before the page is cut, so scrolling for more keeps the order.
  const columnSort = useTableSort(filters.sorted, DEPLOYMENT_SORT);
  const pageRows = columnSort.rows.slice(0, paged.length);

  const running = React.useMemo(() => runningIds(deployments), [deployments]);
  const selectableIds = React.useMemo(
    () =>
      visible
        .filter(
          (d) =>
            !IN_PROGRESS.has(d.status) &&
            !d.appMigrating &&
            !d.appReadOnly &&
            !running.has(d.id),
        )
        .map((d) => d.id),
    [visible, running],
  );
  const inProgressCount = React.useMemo(
    () => visible.filter((d) => IN_PROGRESS.has(d.status)).length,
    [visible],
  );
  const selectableSet = React.useMemo(
    () => new Set(selectableIds),
    [selectableIds],
  );

  const effectiveSelected = React.useMemo(
    () => [...selected].filter((id) => selectableSet.has(id)),
    [selected, selectableSet],
  );
  const selectedCount = effectiveSelected.length;

  const allSelected =
    selectableIds.length > 0 && selectedCount === selectableIds.length;
  const someSelected = selectedCount > 0 && !allSelected;

  function toggleAll(checked: boolean) {
    if (checked) loadAll();
    setSelected(checked ? new Set(selectableIds) : new Set());
  }
  function toggleRow(id: string, checked: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function deleteSelected() {
    const ids = effectiveSelected;
    ids.forEach(remove);
    setSelected(new Set());
    const res = await gqlAction<{ deleteDeployments: number }, number>(
      DELETE_DEPLOYMENTS,
      { ids },
      (d) => d.deleteDeployments,
    );
    if (res.ok) {
      toast.success(t("deleted", { count: res.data ?? 0 }));
    } else {
      ids.forEach(restore);
    }
    router.refresh();
    return res;
  }

  async function deleteAll() {
    const swept = selectableIds;
    swept.forEach(remove);
    setSelected(new Set());
    const res = hasClientNarrower
      ? await gqlAction<{ deleteDeployments: number }, number>(
          DELETE_DEPLOYMENTS,
          { ids: swept },
          (d) => d.deleteDeployments,
        )
      : await gqlAction<{ deleteAllDeployments: number }, number>(
          DELETE_ALL,
          {
            appId: sweepAppId,
            serverId: sweepServerId,
            status: sweepStatus,
          },
          (d) => d.deleteAllDeployments,
        );
    if (res.ok) {
      toast.success(t("deleted", { count: res.data ?? 0 }));
    } else {
      swept.forEach(restore);
    }
    router.refresh();
    return res;
  }

  async function cancelAll() {
    if (hasClientNarrower) {
      const ids = visible
        .filter((d) => IN_PROGRESS.has(d.status))
        .map((d) => d.id);
      const results = await Promise.all(
        ids.map((id) =>
          gqlAction<{ cancelDeployment: boolean }, boolean>(
            CANCEL_ONE,
            { id },
            (d) => d.cancelDeployment,
          ),
        ),
      );
      const failed = results.find((r) => !r.ok);
      if (failed) return failed;
      const stopped = results.filter((r) => r.ok && r.data).length;
      toast.success(t("stopped", { count: stopped }));
      router.refresh();
      return { ok: true as const, data: stopped };
    }
    const res = await gqlAction<{ cancelAllDeployments: number }, number>(
      CANCEL_ALL,
      {
        appId: sweepAppId,
        serverId: sweepServerId,
        status: sweepStatus,
      },
      (d) => d.cancelAllDeployments,
    );
    if (res.ok) {
      toast.success(t("stopped", { count: res.data ?? 0 }));
      router.refresh();
    }
    return res;
  }

  const colSpan =
    5 + (showApp ? 1 : 0) + (showServer ? 1 : 0) + (canDelete ? 1 : 0);
  // Their counts and sweeps read every row, so they wait for the rest of the list.
  const bulkReady = complete;
  const showStopAll = canManage && inProgressCount > 0;
  const showDeleteAll = canDelete && selectableIds.length > 0;

  return (
    <div
      className="space-y-4"
      inert={loading || undefined}
      aria-busy={loading || undefined}
    >
      {(header || actions) && (
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">{header}</div>
          {actions && (
            <Bone box loading={loading}>
              <div className="flex shrink-0 items-center gap-2">{actions}</div>
            </Bone>
          )}
        </div>
      )}

      <DeploymentFilterBar
        filters={filters}
        action={
          (showStopAll || showDeleteAll) && (
            <Bone box loading={loading}>
              <div
                className="flex items-center gap-2"
                onPointerEnter={loadAll}
                onFocus={loadAll}
              >
                {showStopAll && (
                  <Button
                    variant="outline"
                    disabled={!bulkReady}
                    onClick={() => setCancelAllOpen(true)}
                  >
                    <CircleStop />
                    {t("stopAll")}
                    <span className="grid h-5 min-w-5 place-items-center rounded-full bg-warning-wash-strong px-1.5 text-xs text-warning tabular-nums">
                      {inProgressCount}
                    </span>
                  </Button>
                )}
                {showDeleteAll && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="outline"
                        size="icon"
                        aria-label={t("moreActions")}
                      >
                        <MoreHorizontal />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        variant="destructive"
                        disabled={!bulkReady}
                        onSelect={() => setDeleteAllOpen(true)}
                      >
                        <Trash2 className="size-4" />
                        {t("deleteFinished")}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
            </Bone>
          )
        }
      />

      <Card className="overflow-hidden p-0">
        <Table className="max-md:block max-md:[&_td]:whitespace-normal">
          <TableHeader className="max-md:hidden">
            <TableRow className="hover:bg-transparent">
              {canDelete && (
                <TableHead className="w-10">
                  <SimpleTooltip
                    content={
                      selectableIds.length === 0
                        ? t("selectNone")
                        : allSelected
                          ? t("deselectAll")
                          : t("selectFinished")
                    }
                  >
                    <Checkbox
                      checked={
                        allSelected
                          ? true
                          : someSelected
                            ? "indeterminate"
                            : false
                      }
                      disabled={selectableIds.length === 0}
                      onCheckedChange={(v) => toggleAll(v === true)}
                      aria-label={t("selectAll")}
                    />
                  </SimpleTooltip>
                </TableHead>
              )}
              <SortableHead
                column="deployment"
                sort={columnSort.sort}
                onSort={columnSort.toggle}
              >
                {t("columns.deployment")}
              </SortableHead>
              {showApp && (
                <SortableHead
                  column="app"
                  sort={columnSort.sort}
                  onSort={columnSort.toggle}
                >
                  {t("columns.app")}
                </SortableHead>
              )}
              {showServer && (
                <SortableHead
                  className="max-xl:hidden"
                  column="server"
                  sort={columnSort.sort}
                  onSort={columnSort.toggle}
                >
                  {t("columns.server")}
                </SortableHead>
              )}
              <SortableHead
                column="status"
                sort={columnSort.sort}
                onSort={columnSort.toggle}
              >
                {t("columns.status")}
              </SortableHead>
              <SortableHead
                className="max-xl:hidden"
                column="branch"
                sort={columnSort.sort}
                onSort={columnSort.toggle}
              >
                {t("columns.branch")}
              </SortableHead>
              <SortableHead
                column="created"
                sort={columnSort.sort}
                onSort={columnSort.toggle}
              >
                {t("columns.created")}
              </SortableHead>
              <TableHead className="w-28 text-right">
                {t("columns.actions")}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="max-md:block">
            {visible.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell
                  colSpan={colSpan}
                  className="py-8 text-center text-sm text-muted-foreground"
                >
                  {hasFilter ? t("noMatch") : t("empty")}
                </TableCell>
              </TableRow>
            ) : (
              pageRows.map((d) => (
                <DeploymentTableRow
                  key={d.id}
                  d={d}
                  showApp={showApp}
                  showServer={showServer}
                  canManage={canManage}
                  canDelete={canDelete}
                  canRollbackApps={canRollbackApps}
                  running={running.has(d.id)}
                  checked={selectableSet.has(d.id) && selected.has(d.id)}
                  liveStatus={liveStatusOf(d.id, d.status)}
                  onOpen={openDeployment}
                  onToggle={(v) => toggleRow(d.id, v)}
                  onRemoved={() => remove(d.id)}
                  onRestored={() => restore(d.id)}
                  loading={loading}
                />
              ))
            )}
          </TableBody>
        </Table>
      </Card>

      {(hasMore || paged.length > PAGE_SIZE) && (
        <div className="flex items-center justify-center">
          <div ref={sentinelRef} aria-hidden className="h-px w-px" />
          <span className="text-sm text-muted-foreground">
            <Bone loading={loading}>
              {complete ? (
                t("showing", { shown: paged.length, total: visible.length })
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={loadingAll}
                  onClick={loadAll}
                >
                  {loadingAll ? t("loadingMore") : t("loadMore")}
                </Button>
              )}
            </Bone>
          </span>
        </div>
      )}

      <FloatingBar open={selectedCount > 0}>
        <span className="text-sm font-medium whitespace-nowrap">
          {tsel("selected", { count: selectedCount })}
        </span>
        <span className="mx-1.5 h-5 w-px bg-border" />
        <Button
          variant="ghost"
          size="sm"
          className="text-destructive hover:text-destructive"
          onClick={() => setDeleteSelectedOpen(true)}
        >
          <Trash2 className="size-4" />
          {t("deleteSelected", { count: selectedCount })}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setSelected(new Set())}
        >
          <X className="size-4" />
          {t("clear")}
        </Button>
      </FloatingBar>

      <ConfirmAction
        open={deleteSelectedOpen}
        onOpenChange={setDeleteSelectedOpen}
        title={t("deleteSelectedTitle", { count: selectedCount })}
        description={t("deleteSelectedDescription")}
        consequence={t("consequence")}
        confirmLabel={t("delete")}
        optimistic
        onConfirm={deleteSelected}
      />
      <ConfirmAction
        open={deleteAllOpen}
        onOpenChange={setDeleteAllOpen}
        title={t(
          capped && !hasClientNarrower ? "deleteAllAtLeast" : "deleteAllTitle",
          { count: selectableIds.length },
        )}
        description={t.rich("deleteAllDescription", {
          scope: scopeText,
          strong: (c) => <strong>{c}</strong>,
        })}
        consequence={t("consequence")}
        confirmLabel={t("deleteAll")}
        optimistic
        onConfirm={deleteAll}
      />
      <ConfirmAction
        open={cancelAllOpen}
        onOpenChange={setCancelAllOpen}
        variant="default"
        title={t("stopAllTitle", { count: inProgressCount })}
        description={t.rich("stopAllDescription", {
          scope: scopeText,
          strong: (c) => <strong>{c}</strong>,
        })}
        consequence={t("stopAllConsequence")}
        confirmLabel={t("stopAll")}
        onConfirm={cancelAll}
      />
    </div>
  );
}

const HOUR = 3_600_000;

// Typical lengths: an auto-layout table sizes its columns from the widest content.
function placeholderRows(appId?: string): DeploymentRow[] {
  const now = Date.now();
  return Array.from({ length: PAGE_SIZE + 1 }, (_, i) => ({
    id: `loading-${i}`,
    appId: appId ?? `app-${i % 3}`,
    appSlug: "app",
    serviceName: ["old-blog", "Site Starter", "legacy-proxy"][i % 3]!,
    serverId: "server",
    serverName: "eu-main-1",
    commitMessage: "feat: add the multi-page export",
    commitSha: "0000000",
    commitUrl: null,
    status: "ready",
    branch: i % 3 ? "main" : "feat/login",
    createdAt: new Date(now - (i < 3 ? 10 : 60) * 24 * HOUR).toISOString(),
    creator: "A teammate",
    url: i % 3 === 1 ? "https://app.example.com" : "",
  }));
}

/** The table while its page loads: the real chrome over placeholder rows. */
export function DeploymentsTableSkeleton({
  header,
  actions,
  showApp = false,
  showServer = false,
  scopeAppId,
}: {
  header?: React.ReactNode;
  actions?: React.ReactNode;
  showApp?: boolean;
  showServer?: boolean;
  scopeAppId?: string;
}) {
  const [rows] = React.useState(() => placeholderRows(scopeAppId));
  return (
    <DeploymentsTable
      loading
      header={header}
      actions={actions}
      showApp={showApp}
      showServer={showServer}
      scopeAppId={scopeAppId}
      canManage
      canDelete
      deployments={rows}
    />
  );
}
