"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { Archive, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  SortableHead,
  useTableSort,
  type SortState,
} from "@/components/ui/table-sort";
import {
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { LivePulse } from "@/components/layout/team-pulse";
import { RecoveryKeyNudge } from "@/components/storage/recovery-key";
import { RestoreFromFile } from "@/components/storage/restore-from-file";
import { OptimisticList } from "@/components/shared/optimistic-list";
import type { BackupDTO } from "@/lib/data/backups/schedules";
import type { BackupRun } from "@/lib/types/backup";
import type { BackupTarget, Destination } from "./target";
import { BackUpMenu } from "./back-up-menu";
import { BackUpNow } from "./back-up-now";
import { ScheduleBackup } from "./schedule-wizard";
import { ScheduleRow, ScheduleRowSkeleton } from "./schedule-row";
import { PendingRunRow, RunRow, RunRowSkeleton } from "./run-row";
import { NoBackupsArt, NoSchedulesArt } from "@/components/art/data";

const SCHEDULE_SORT = {
  name: (b: BackupDTO) => b.name,
  destination: (b: BackupDTO) => b.destinationName,
  schedule: (b: BackupDTO) => b.schedule,
  retention: (b: BackupDTO) => b.retentionCount,
  lastRun: (b: BackupDTO) =>
    b.lastStatus === "never" || !b.lastRunAt ? null : Date.parse(b.lastRunAt),
  enabled: (b: BackupDTO) => b.enabled,
};
const RUN_SORT = {
  backup: (r: BackupRun) => Date.parse(r.startedAt),
  size: (r: BackupRun) => r.sizeBytes,
};
type Sorted<K extends string> = {
  sort: SortState<K>;
  toggle: (column: K) => void;
};

export function BackupsPanel({
  target,
  schedules,
  runs,
  destinations,
  canManage,
  canRestore,
  canDelete,
  canTestDestinations,
}: {
  target: BackupTarget;
  schedules: BackupDTO[];
  runs: BackupRun[];
  destinations: Destination[];
  canManage: boolean;
  canRestore: boolean;
  canDelete: boolean;
  canTestDestinations: boolean;
}) {
  const t = useTranslations("backups");
  const router = useRouter();
  const noDeps = destinations.length === 0;
  const [runOpen, setRunOpen] = React.useState(false);
  const [scheduleOpen, setScheduleOpen] = React.useState(false);
  const [fileOpen, setFileOpen] = React.useState(false);
  const destName = React.useMemo(
    () => new Map(destinations.map((d) => [d.id, d.name] as const)),
    [destinations],
  );

  const sortedSchedules = useTableSort(schedules, SCHEDULE_SORT);
  const sortedRuns = useTableSort(runs, RUN_SORT);
  const [pending, setPending] = React.useState<
    { id: number; destinationId: string; baseline: number }[]
  >([]);
  const runningNow = runs.filter((r) => r.status === "running").length;
  const [seenRunning, setSeenRunning] = React.useState(runningNow);
  if (runningNow !== seenRunning) {
    setSeenRunning(runningNow);
    if (pending.some((x) => runningNow > x.baseline))
      setPending((p) => p.filter((x) => runningNow <= x.baseline));
  }

  const nextPendingId = React.useRef(0);
  const startRun = React.useCallback(
    (destinationId: string, run: () => Promise<unknown>) => {
      const id = nextPendingId.current++;
      setPending((p) => [...p, { id, destinationId, baseline: runningNow }]);
      void run().finally(() => setPending((p) => p.filter((x) => x.id !== id)));
    },
    [runningNow],
  );

  const unsavedKeyDestinations = React.useMemo(() => {
    if (!canTestDestinations) return [];
    const used = new Set([
      ...schedules.map((s) => s.destinationId),
      ...runs.map((r) => r.destinationId),
    ]);
    return destinations.filter(
      (d) => used.has(d.id) && d.encrypted && !d.recoveryKeySavedAt,
    );
  }, [canTestDestinations, schedules, runs, destinations]);

  return (
    <div className="space-y-8">
      <LivePulse kind="backup" />
      <BackupsHeader
        kind={target.kind}
        actions={
          <BackUpMenu
            canManage={canManage}
            canRestore={canRestore}
            noDestinations={noDeps}
            onRunNow={() => setRunOpen(true)}
            onNewSchedule={() => setScheduleOpen(true)}
            onRestoreFromFile={() => setFileOpen(true)}
          />
        }
      />
      <BackUpNow
        target={target}
        destinations={destinations}
        canTestDestinations={canTestDestinations}
        open={runOpen}
        onOpenChange={setRunOpen}
        onStart={startRun}
      />
      <ScheduleBackup
        target={target}
        destinations={destinations}
        canTestDestinations={canTestDestinations}
        open={scheduleOpen}
        onOpenChange={setScheduleOpen}
      />
      <RestoreFromFile
        target={target}
        open={fileOpen}
        onOpenChange={setFileOpen}
      />
      {unsavedKeyDestinations.map((d) => (
        <RecoveryKeyNudge
          key={d.id}
          destinationId={d.id}
          title={t("recoveryKey.saveFor", { name: d.name })}
          description={t("recoveryKey.nudgeDescription")}
          onSaved={() => router.refresh()}
        />
      ))}

      {(schedules.length > 0 || runs.length > 0 || pending.length > 0) && (
        <section className="space-y-3">
          <h2 className="text-sm font-medium">{t("panel.schedules")}</h2>
          {schedules.length === 0 ? (
            <EmptyState
              graphic={<NoSchedulesArt />}
              title={t("panel.noSchedulesTitle")}
              docs="backups.schedule"
              description={t("panel.noSchedulesDescription", {
                kind: target.kind,
              })}
            />
          ) : (
            <div className="rounded-xl border border-border">
              <Table>
                <SchedulesHead sorted={sortedSchedules} />
                <TableBody>
                  <OptimisticList>
                    {sortedSchedules.rows.map((s) => (
                      <ScheduleRow
                        key={s.id}
                        schedule={s}
                        target={target}
                        destinations={destinations}
                        canManage={canManage}
                        canTestDestinations={canTestDestinations}
                        onStart={startRun}
                      />
                    ))}
                  </OptimisticList>
                </TableBody>
              </Table>
            </div>
          )}
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-sm font-medium">{t("panel.restorePoints")}</h2>
        {runs.length === 0 && pending.length === 0 ? (
          <EmptyState
            graphic={<NoBackupsArt />}
            title={t("panel.noBackupsTitle")}
            docs="backups.schedule"
            description={t("panel.noBackupsDescription")}
          />
        ) : (
          <div className="rounded-xl border border-border">
            <Table>
              <RunsHead sorted={sortedRuns} />
              <TableBody>
                {pending.map((p) => (
                  <PendingRunRow
                    key={p.id}
                    destinationName={
                      destName.get(p.destinationId) ??
                      t("panel.unknownDestination")
                    }
                    canRestore={canRestore}
                  />
                ))}
                <OptimisticList>
                  {sortedRuns.rows.map((run) => (
                    <RunRow
                      key={run.id}
                      run={run}
                      target={target}
                      canRestore={canRestore}
                      canDelete={canDelete}
                      canManage={canManage}
                      destinationName={
                        destName.get(run.destinationId) ??
                        t("panel.unknownDestination")
                      }
                    />
                  ))}
                </OptimisticList>
              </TableBody>
            </Table>
          </div>
        )}
      </section>
    </div>
  );
}

function BackupsHeader({
  kind,
  actions,
}: {
  kind: BackupTarget["kind"];
  actions: React.ReactNode;
}) {
  const t = useTranslations("backups.panel");
  return (
    <PageHeader
      level="section"
      docs="backups.overview"
      title={t("title")}
      description={t("description", { kind })}
      actions={actions}
    />
  );
}

function headOf<K extends string>(sorted: Sorted<K> | undefined) {
  return function Head(column: K, label: string, className?: string) {
    return sorted ? (
      <SortableHead
        column={column}
        sort={sorted.sort}
        onSort={sorted.toggle}
        align={className?.includes("text-right") ? "right" : "left"}
        className={className}
      >
        {label}
      </SortableHead>
    ) : (
      <TableHead className={className}>{label}</TableHead>
    );
  };
}

function SchedulesHead({
  sorted,
}: {
  sorted?: Sorted<keyof typeof SCHEDULE_SORT>;
}) {
  const t = useTranslations("backups.columns");
  const head = headOf(sorted);
  return (
    <TableHeader>
      <TableRow>
        {head("name", t("name"))}
        {head("destination", t("destination"))}
        {head("schedule", t("schedule"))}
        {head("retention", t("retention"))}
        {head("lastRun", t("lastRun"))}
        {head("enabled", t("enabled"))}
        <TableHead className="text-right" />
      </TableRow>
    </TableHeader>
  );
}

function RunsHead({ sorted }: { sorted?: Sorted<keyof typeof RUN_SORT> }) {
  const t = useTranslations("backups.columns");
  const head = headOf(sorted);
  return (
    <TableHeader>
      <TableRow>
        {head("backup", t("backup"))}
        {head("size", t("size"), "text-right")}
        <TableHead className="w-px" />
      </TableRow>
    </TableHeader>
  );
}

/** The panel while its schedules and restore points load: one schedule, three runs. */
export function BackupsPanelSkeleton({ kind }: { kind: BackupTarget["kind"] }) {
  const t = useTranslations("backups");
  return (
    <div className="space-y-8" aria-busy>
      <BackupsHeader
        kind={kind}
        actions={
          <Button size="sm" disabled>
            <Archive className="size-4" />
            {t("menu.backUp")}
            <ChevronDown className="size-3.5 opacity-70" />
          </Button>
        }
      />
      <section className="space-y-3">
        <h2 className="text-sm font-medium">{t("panel.schedules")}</h2>
        <div className="rounded-xl border border-border">
          <Table>
            <SchedulesHead />
            <TableBody>
              <ScheduleRowSkeleton />
            </TableBody>
          </Table>
        </div>
      </section>
      <section className="space-y-3">
        <h2 className="text-sm font-medium">{t("panel.restorePoints")}</h2>
        <div className="rounded-xl border border-border">
          <Table>
            <RunsHead />
            <TableBody>
              <RunRowSkeleton />
              <RunRowSkeleton />
              <RunRowSkeleton />
            </TableBody>
          </Table>
        </div>
      </section>
    </div>
  );
}
