"use client";

import * as React from "react";
import Link from "@/components/ui/link";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import {
  ChevronRight,
  Loader2,
  Pencil,
  Play,
  Plus,
  Settings,
  Trash2,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Bone } from "@/components/ui/skeleton";
import { RowActions } from "@/components/shared/row-actions";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { LivePulse } from "@/components/layout/team-pulse";
import { EmptyState } from "@/components/shared/empty-state";
import { DocsLink } from "@/components/ui/docs-link";
import { ScheduleLabel } from "@/components/shared/schedule-picker";
import { SettingsShortcut } from "@/components/shared/settings-shortcut";
import {
  OptimisticList,
  useOptimisticRow,
} from "@/components/shared/optimistic-list";
import { CronJobDialog } from "@/components/crons/cron-job-dialog";
import { CronRunHistory } from "@/components/crons/cron-run-history";
import { nextCronRunInZone } from "@/lib/crons/cron-tz";
import { CRON_RUN_STATUS } from "@/lib/crons/run-status";
import { gqlAction } from "@/lib/graphql-client";
import type { CronJobDTO } from "@/lib/data/crons/dto";
import { CronsOffArt, NoCronJobsArt } from "@/components/art/data";
import { useFormats } from "@/lib/i18n/format";

const RUN_NOW = /* GraphQL */ `
  mutation ($id: ID!) {
    runCronJobNow(id: $id) {
      id
      status
      error
    }
  }
`;

const DELETE = /* GraphQL */ `
  mutation ($id: ID!) {
    deleteCronJob(id: $id)
  }
`;

function LastStatus({ job }: { job: CronJobDTO }) {
  const t = useTranslations("crons");
  const f = useFormats();
  if (job.running) {
    return (
      <SimpleTooltip content={t("list.inFlight")}>
        <Badge variant="warning" className="text-[10px] font-normal">
          {t("runStatus.running")}
        </Badge>
      </SimpleTooltip>
    );
  }
  if (!job.lastStatus) {
    return (
      <span className="text-xs text-muted-foreground">
        {t("list.neverRun")}
      </span>
    );
  }
  const m = CRON_RUN_STATUS[job.lastStatus];
  return (
    <SimpleTooltip
      content={
        job.lastRunAt
          ? t("list.lastRunAgo", { time: f.timeAgo(job.lastRunAt) })
          : t("list.lastRun")
      }
    >
      <Badge
        variant={m?.variant ?? "muted"}
        className="text-[10px] font-normal"
      >
        {m ? t(`runStatus.${m.label}`) : job.lastStatus}
      </Badge>
    </SimpleTooltip>
  );
}

function CronJobRow({
  job,
  nextRunAt,
  targetKind,
  targetId,
  services,
  primaryService,
  canManage,
}: {
  job: CronJobDTO;
  nextRunAt: number | null;
  targetKind: "app" | "database";
  targetId: string;
  services: string[];
  primaryService: string | null;
  canManage: boolean;
}) {
  const t = useTranslations("crons");
  const tCommon = useTranslations("common");
  const f = useFormats();
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const { hide, restore } = useOptimisticRow(job.id);
  const [pending, startTransition] = React.useTransition();
  const [historyKey, setHistoryKey] = React.useState(0);

  function runNow() {
    startTransition(async () => {
      const res = await gqlAction<{
        runCronJobNow: { status: string; error: string | null };
      }>(RUN_NOW, { id: job.id });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      const run = res.data?.runCronJobNow;
      if (run?.status === "skipped") {
        toast.warning(run.error ?? t("runStatus.skipped"));
      } else {
        toast.success(
          run?.status === "running" ? t("list.started") : t("list.finished"),
        );
      }
      setOpen(true);
      setHistoryKey((k) => k + 1);
      router.refresh();
    });
  }

  function remove() {
    setConfirmDelete(false);
    hide();
    startTransition(async () => {
      const res = await gqlAction(DELETE, { id: job.id });
      if (res.ok) toast.success(t("list.deleted"));
      else {
        restore();
        toast.error(res.error);
      }
      router.refresh();
    });
  }

  return (
    <>
      <div className="rounded-lg border border-border">
        <div className="flex items-center gap-3 p-3">
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            className="flex min-w-0 flex-1 items-center gap-3 text-left"
            aria-expanded={open}
          >
            <ChevronRight
              className={`size-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-90" : ""}`}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate text-sm font-medium">{job.name}</span>
                {!job.enabled && (
                  <Badge variant="muted" className="text-[10px] font-normal">
                    {t("list.disabled")}
                  </Badge>
                )}
                <LastStatus job={job} />
              </div>
              <p className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                <ScheduleLabel cron={job.schedule} timezone={job.timezone} />
                {nextRunAt !== null && (
                  <span suppressHydrationWarning>
                    {t("list.next", { time: f.timeAgo(nextRunAt) })}
                  </span>
                )}
                {job.service && (
                  <span className="font-mono">· {job.service}</span>
                )}
              </p>
            </div>
          </button>
          {canManage && (
            <RowActions
              title={job.name}
              actions={[
                {
                  label: t("runNow"),
                  icon: Play,
                  disabled: pending,
                  onSelect: runNow,
                },
                {
                  label: t("edit"),
                  icon: Pencil,
                  onSelect: () => setEditing(true),
                },
                {
                  label: t("delete"),
                  icon: Trash2,
                  destructive: true,
                  onSelect: () => setConfirmDelete(true),
                },
              ]}
            >
              <div className="flex shrink-0 items-center gap-1">
                <SimpleTooltip content={t("runNow")}>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={runNow}
                    disabled={pending}
                    aria-label={t("list.runAria", { name: job.name })}
                  >
                    {pending ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <Play className="size-4" />
                    )}
                  </Button>
                </SimpleTooltip>
                <SimpleTooltip content={t("edit")}>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setEditing(true)}
                    aria-label={t("list.editAria", { name: job.name })}
                  >
                    <Pencil className="size-4" />
                  </Button>
                </SimpleTooltip>
                <SimpleTooltip content={t("delete")}>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setConfirmDelete(true)}
                    aria-label={t("list.deleteAria", { name: job.name })}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </SimpleTooltip>
              </div>
            </RowActions>
          )}
        </div>
        {open && (
          <div className="border-t border-border p-3">
            {job.description && (
              <p className="mb-3 text-sm text-muted-foreground">
                {job.description}
              </p>
            )}
            <pre className="mb-3 overflow-x-auto rounded-xl bg-surface p-2 font-mono text-xs">
              {job.command}
            </pre>
            <CronRunHistory
              key={historyKey}
              jobId={job.id}
              canManage={canManage}
              onRunNow={runNow}
              runningNow={pending}
            />
          </div>
        )}
      </div>

      {editing && (
        <CronJobDialog
          open
          onOpenChange={setEditing}
          targetKind={targetKind}
          targetId={targetId}
          services={services}
          primaryService={primaryService}
          job={job}
        />
      )}

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("list.deleteTitle")}</DialogTitle>
            <DialogDescription className="mt-1">
              {t("list.deleteDescription", { name: job.name })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(false)}>
              {tCommon("cancel")}
            </Button>
            <Button variant="destructive" onClick={remove} disabled={pending}>
              {t("delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function CronJobsList({
  targetKind,
  targetId,
  enabled,
  jobs,
  services,
  primaryService,
  canManage,
  settingsHref,
}: {
  targetKind: "app" | "database";
  targetId: string;
  enabled: boolean;
  jobs: CronJobDTO[];
  services: string[];
  primaryService: string | null;
  canManage: boolean;
  settingsHref: string;
}) {
  const t = useTranslations("crons.list");
  const [creating, setCreating] = React.useState(false);

  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const nextRuns = jobs.map((j) =>
    j.enabled
      ? (nextCronRunInZone(j.schedule, new Date(now), j.timezone)?.getTime() ??
        null)
      : null,
  );

  if (!enabled) {
    return (
      <EmptyState
        graphic={<CronsOffArt />}
        title={t("offTitle")}
        docs="cron.turnOn"
        description={t("offDescription")}
        action={
          <Button asChild size="sm">
            <Link href={settingsHref}>{t("openAdvanced")}</Link>
          </Button>
        }
      />
    );
  }

  const newJobButton = canManage ? (
    <Button variant="outline" size="sm" onClick={() => setCreating(true)}>
      <Plus className="size-4" />
      {t("newJob")}
    </Button>
  ) : null;

  return (
    <div className="space-y-4">
      <ListHeader>
        <SettingsShortcut href={settingsHref} label={t("settings")} />
        {newJobButton}
      </ListHeader>

      {jobs.length === 0 ? (
        <EmptyState
          graphic={<NoCronJobsArt />}
          title={t("emptyTitle")}
          docs="cron.create"
          description={t("emptyDescription")}
        />
      ) : (
        <Card>
          <CardContent className="space-y-2 pt-6">
            <OptimisticList>
              {jobs.map((job, i) => (
                <CronJobRow
                  key={job.id}
                  job={job}
                  nextRunAt={nextRuns[i]}
                  targetKind={targetKind}
                  targetId={targetId}
                  services={services}
                  primaryService={primaryService}
                  canManage={canManage}
                />
              ))}
            </OptimisticList>
          </CardContent>
        </Card>
      )}

      <LivePulse kind="cron" />

      {creating && (
        <CronJobDialog
          open
          onOpenChange={setCreating}
          targetKind={targetKind}
          targetId={targetId}
          services={services}
          primaryService={primaryService}
        />
      )}
    </div>
  );
}

function ListHeader({ children }: { children: React.ReactNode }) {
  const t = useTranslations("crons");
  return (
    <div className="flex items-center justify-between gap-3">
      <div>
        <h3 className="text-sm font-medium">{t("title")}</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("list.description")} <DocsLink topic="cron.overview" />
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}

const NO_OP = () => {};

/** The list while it loads, for a member who can manage: one job row. */
export function CronJobsListSkeleton() {
  const t = useTranslations("crons");
  return (
    <div className="space-y-4" aria-busy>
      <ListHeader>
        <Button
          variant="ghost"
          size="icon-sm"
          disabled
          aria-label={t("list.settings")}
        >
          <Settings className="size-4" />
        </Button>
        <Button variant="outline" size="sm" disabled>
          <Plus className="size-4" />
          {t("list.newJob")}
        </Button>
      </ListHeader>
      <Card>
        <CardContent className="space-y-2 pt-6">
          <div className="rounded-lg border border-border">
            <div className="flex items-center gap-3 p-3">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium">
                      <Bone>{t("list.skeletonName")}</Bone>
                    </span>
                    <Bone box>
                      <Badge
                        variant="success"
                        className="text-[10px] font-normal"
                      >
                        {t("runStatus.succeeded")}
                      </Badge>
                    </Bone>
                  </div>
                  <p className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                    <Bone className="text-xs">
                      {t("list.skeletonSchedule")}
                    </Bone>
                    <Bone>{t("list.skeletonNext")}</Bone>
                  </p>
                </div>
              </div>
              <RowActions
                title={t("list.skeletonTitle")}
                actions={[
                  { label: t("runNow"), icon: Play, onSelect: NO_OP },
                  { label: t("edit"), icon: Pencil, onSelect: NO_OP },
                ]}
              >
                <div className="flex shrink-0 items-center gap-1">
                  {[Play, Pencil, Trash2].map((Icon, i) => (
                    <Button key={i} variant="ghost" size="icon" disabled>
                      <Icon className="size-4" />
                    </Button>
                  ))}
                </div>
              </RowActions>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
