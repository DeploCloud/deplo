"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { Ban, Boxes, CircleDot, HardDrive, Play, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SortableHead, useTableSort } from "@/components/ui/table-sort";
import {
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { EmptyState } from "@/components/shared/empty-state";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { useCardSelection } from "@/components/shared/use-card-selection";
import {
  SelectableCard,
  SelectionBar,
  SelectionCanvas,
  useSelectionShortcuts,
} from "@/components/shared/card-selection";
import { ListToolbar, type ListView } from "@/components/shared/list-toolbar";
import { countBy, inAny } from "@/components/shared/facet-filtering";
import { OptimisticList } from "@/components/shared/optimistic-list";
import { BackupRow } from "@/components/storage/backup-row";
import { BackupCard } from "@/components/storage/backup-card";
import { gqlAction } from "@/lib/graphql-client";
import type { BackupDTO } from "@/lib/data/backups/schedules";
import type { DestinationOption } from "@/lib/data/destinations/dto";
import { NoMatchingBackupsArt } from "@/components/art/data";

const STATUS_LABELS: Record<string, string> = {
  success: "Succeeded",
  failed: "Failed",
  running: "Running",
  never: "Never run",
};
const STATUS_OPTIONS = Object.entries(STATUS_LABELS).map(([value, label]) => ({
  value,
  label,
}));
const TARGET_OPTIONS = [
  { value: "app", label: "Apps" },
  { value: "database", label: "Databases" },
];

const BACKUP_SORT = {
  name: (b: BackupDTO) => b.name,
  target: (b: BackupDTO) =>
    b.targetKind === "app" ? b.serviceName : b.databaseName,
  destination: (b: BackupDTO) => b.destinationName,
  schedule: (b: BackupDTO) => b.schedule,
  retention: (b: BackupDTO) => b.retentionCount,
  lastRun: (b: BackupDTO) =>
    b.lastStatus === "never" || !b.lastRunAt ? null : Date.parse(b.lastRunAt),
  enabled: (b: BackupDTO) => b.enabled,
};

export function BackupsView({
  backups,
  destinations,
  canManage,
  canRestore,
  canTestDestinations,
  createButton,
}: {
  backups: BackupDTO[];
  destinations: DestinationOption[];
  canManage: boolean;
  canRestore: boolean;
  canTestDestinations: boolean;
  createButton: React.ReactNode;
}) {
  const [query, setQuery] = React.useState("");
  const [targets, setTargets] = React.useState<string[]>([]);
  const [statuses, setStatuses] = React.useState<string[]>([]);
  const [picked, setPicked] = React.useState<string[]>([]);
  const [view, setView] = React.useState<ListView>("grid");
  const router = useRouter();

  const q = query.trim().toLowerCase();
  const filtered = backups.filter((b) => {
    if (!inAny(targets, [b.targetKind])) return false;
    if (!inAny(statuses, [b.lastStatus])) return false;
    if (!inAny(picked, [b.destinationId])) return false;
    if (!q) return true;
    return [b.name, b.serviceName, b.databaseName, b.destinationName].some(
      (v) => v?.toLowerCase().includes(q),
    );
  });

  const rowProps = { destinations, canManage, canRestore, canTestDestinations };

  const visibleIds = filtered.map((b) => b.id);
  const sorted = useTableSort(filtered, BACKUP_SORT);
  const selection = useCardSelection(visibleIds);
  const {
    selected,
    marqueeRef,
    canvasRef,
    onItemClick,
    clear: clearSelection,
    selectAll,
  } = selection;
  const selectedIds = visibleIds.filter((id) => selected.has(id));
  const selectionCount = selectedIds.length;
  const [bulkDeleteOpen, setBulkDeleteOpen] = React.useState(false);
  useSelectionShortcuts({
    count: selectionCount,
    selectAll,
    clear: clearSelection,
    onDelete: canManage ? () => setBulkDeleteOpen(true) : undefined,
  });

  const selectionNoun = `${selectionCount} schedule${selectionCount === 1 ? "" : "s"}`;

  async function bulkRun(
    mutation: string,
    vars: (id: string) => Record<string, unknown>,
    success: string,
  ) {
    const results = await Promise.all(
      selectedIds.map((id) => gqlAction(mutation, vars(id))),
    );
    router.refresh();
    const failed = results.find((r) => !r.ok);
    if (failed && !failed.ok) toast.error(failed.error);
    else {
      toast.success(success);
      clearSelection();
    }
    return failed ?? { ok: true as const, data: undefined };
  }

  return (
    <div className="space-y-4">
      <ListToolbar
        query={query}
        onQuery={setQuery}
        placeholder="Search backups"
        facets={[
          {
            id: "target",
            label: "Target",
            icon: Boxes,
            options: TARGET_OPTIONS,
            values: targets,
            counts: countBy(backups, (b) => b.targetKind),
            onChange: setTargets,
          },
          {
            id: "status",
            label: "Last run",
            icon: CircleDot,
            options: STATUS_OPTIONS,
            values: statuses,
            counts: countBy(backups, (b) => b.lastStatus),
            onChange: setStatuses,
          },
          {
            id: "destination",
            label: "Destination",
            icon: HardDrive,
            options: destinations.map((d) => ({ value: d.id, label: d.name })),
            values: picked,
            counts: countBy(backups, (b) => b.destinationId),
            onChange: setPicked,
            searchable: true,
          },
        ]}
        view={view}
        onView={setView}
        listLabel="Table view"
        action={createButton}
      />

      <SelectionCanvas canvasRef={canvasRef} marqueeRef={marqueeRef}>
        {filtered.length === 0 ? (
          <EmptyState
            graphic={<NoMatchingBackupsArt />}
            title="No matching backups"
            description="No backup schedule matches the current search and filters."
          />
        ) : view === "grid" ? (
          <div className="deplo-cards grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <OptimisticList>
              {filtered.map((b) => (
                <SelectableCard
                  key={b.id}
                  id={b.id}
                  selected={selected.has(b.id)}
                  onSelect={(e) => onItemClick(b.id, e)}
                >
                  <BackupCard backup={b} {...rowProps} />
                </SelectableCard>
              ))}
            </OptimisticList>
          </div>
        ) : (
          <div className="rounded-xl border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <SortableHead
                    column="name"
                    sort={sorted.sort}
                    onSort={sorted.toggle}
                  >
                    Name
                  </SortableHead>
                  <SortableHead
                    column="target"
                    sort={sorted.sort}
                    onSort={sorted.toggle}
                  >
                    Target
                  </SortableHead>
                  <SortableHead
                    column="destination"
                    sort={sorted.sort}
                    onSort={sorted.toggle}
                  >
                    Destination
                  </SortableHead>
                  <SortableHead
                    column="schedule"
                    sort={sorted.sort}
                    onSort={sorted.toggle}
                  >
                    Schedule
                  </SortableHead>
                  <SortableHead
                    column="retention"
                    sort={sorted.sort}
                    onSort={sorted.toggle}
                  >
                    Retention
                  </SortableHead>
                  <SortableHead
                    column="lastRun"
                    sort={sorted.sort}
                    onSort={sorted.toggle}
                  >
                    Last run
                  </SortableHead>
                  <SortableHead
                    column="enabled"
                    sort={sorted.sort}
                    onSort={sorted.toggle}
                  >
                    Enabled
                  </SortableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <OptimisticList>
                  {sorted.rows.map((b) => (
                    <BackupRow
                      key={b.id}
                      backup={b}
                      {...rowProps}
                      selected={selected.has(b.id)}
                      onSelect={onItemClick}
                    />
                  ))}
                </OptimisticList>
              </TableBody>
            </Table>
          </div>
        )}
      </SelectionCanvas>

      <SelectionBar
        count={selectionCount}
        onSelectAll={selectAll}
        onClear={clearSelection}
      >
        {canManage && (
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                void bulkRun(
                  TOGGLE_BACKUP,
                  (id) => ({ id, enabled: true }),
                  `${selectionNoun} enabled`,
                )
              }
            >
              <Play className="size-4" />
              Enable
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                void bulkRun(
                  TOGGLE_BACKUP,
                  (id) => ({ id, enabled: false }),
                  `${selectionNoun} disabled`,
                )
              }
            >
              <Ban className="size-4" />
              Disable
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive hover:text-destructive"
              onClick={() => setBulkDeleteOpen(true)}
            >
              <Trash2 className="size-4" />
              Delete
            </Button>
          </>
        )}
      </SelectionBar>

      <ConfirmAction
        open={bulkDeleteOpen}
        onOpenChange={setBulkDeleteOpen}
        title={`Delete ${selectionNoun}?`}
        description={`${selectionCount === 1 ? "It stops" : "They stop"} running. Backups already made are not deleted.`}
        confirmLabel={`Delete ${selectionCount === 1 ? "schedule" : "schedules"}`}
        onConfirm={() =>
          bulkRun(
            `mutation($id: ID!) { deleteBackupSchedule(id: $id) }`,
            (id) => ({ id }),
            `${selectionNoun} deleted`,
          )
        }
      />
    </div>
  );
}

const TOGGLE_BACKUP = `mutation($id: ID!, $enabled: Boolean!) {
  setBackupScheduleEnabled(id: $id, enabled: $enabled)
}`;
