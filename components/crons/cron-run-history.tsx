"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { Loader2, Play, Square } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { CRON_RUN_STATUS } from "@/lib/crons/run-status";
import { gql, gqlAction } from "@/lib/graphql-client";
import type { CronRunDTO } from "@/lib/data/crons/dto";
import { useFormats } from "@/lib/i18n/format";

const POLL_MS = 5_000;

const RUNS = /* GraphQL */ `
  query ($jobId: ID!) {
    cronRuns(jobId: $jobId, limit: 20) {
      id
      status
      trigger
      actor
      startedAt
      finishedAt
      attempt
      maxAttempts
      retrying
      exitCode
      stdout
      stderr
      error
      container
    }
  }
`;

const CANCEL = /* GraphQL */ `
  mutation ($id: ID!) {
    cancelCronRun(id: $id)
  }
`;

function RunRow({
  run,
  canManage,
  onChanged,
  onRunNow,
  runningNow,
}: {
  run: CronRunDTO;
  canManage: boolean;
  onChanged: () => void;
  onRunNow?: () => void;
  runningNow?: boolean;
}) {
  const t = useTranslations("crons");
  const f = useFormats();
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const meta = CRON_RUN_STATUS[run.status];
  const output = [run.stdout, run.stderr].filter(Boolean).join("\n");

  function cancel() {
    startTransition(async () => {
      const res = await gqlAction(CANCEL, { id: run.id });
      if (res.ok) {
        toast.success(t("history.stopped"));
        onChanged();
        router.refresh();
      } else toast.error(res.error);
    });
  }

  return (
    <div className="rounded-md border border-border">
      <div className="flex items-center gap-3 px-3 py-2">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
        >
          <Badge
            variant={meta?.variant ?? "muted"}
            className="shrink-0 text-[10px] font-normal"
          >
            {run.retrying
              ? t("history.retrying")
              : meta
                ? t(`runStatus.${meta.label}`)
                : run.status}
          </Badge>
          <span className="truncate text-xs text-muted-foreground">
            {f.timeAgo(run.startedAt)}
            {run.trigger === "manual"
              ? ` · ${t("history.by", { actor: run.actor })}`
              : ""}
            {run.attempt > 0
              ? ` · ${t("history.attempt", { attempt: run.attempt + 1, max: run.maxAttempts })}`
              : ""}
            {run.exitCode != null && run.status !== "running"
              ? ` · ${t("history.exit", { code: run.exitCode })}`
              : ""}
          </span>
        </button>
        {canManage && run.status === "running" && (
          <SimpleTooltip content={t("history.stop")}>
            <Button
              variant="ghost"
              size="icon"
              onClick={cancel}
              disabled={pending}
              aria-label={t("history.stop")}
            >
              {pending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Square className="size-4" />
              )}
            </Button>
          </SimpleTooltip>
        )}
        {canManage && onRunNow && run.status === "server_lost" && (
          <SimpleTooltip content={t("runNow")}>
            <Button
              variant="ghost"
              size="icon"
              onClick={onRunNow}
              disabled={runningNow}
              aria-label={t("runNow")}
            >
              {runningNow ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Play className="size-4" />
              )}
            </Button>
          </SimpleTooltip>
        )}
      </div>
      {open && (
        <div className="space-y-2 border-t border-border px-3 py-2">
          {meta?.note && (
            <p className="text-xs text-muted-foreground">
              {t(`runNote.${meta.note}`)}
            </p>
          )}
          {run.error && (
            <p className="text-xs text-muted-foreground">{run.error}</p>
          )}
          {run.attempt > 0 && (
            <p className="text-xs text-muted-foreground">
              {t("history.lastOf", { count: run.attempt + 1 })}
            </p>
          )}
          {output ? (
            <pre className="max-h-80 overflow-auto rounded-xl bg-surface p-2 font-mono text-xs">
              {output}
            </pre>
          ) : (
            <p className="text-xs text-muted-foreground">
              {run.status === "running"
                ? t("history.outputLater")
                : t("history.noOutput")}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function CronRunHistory({
  jobId,
  canManage,
  onRunNow,
  runningNow,
}: {
  jobId: string;
  canManage: boolean;
  /** Offered on a run lost with its server, which Deplo never runs again on its own. */
  onRunNow?: () => void;
  runningNow?: boolean;
}) {
  const t = useTranslations("crons.history");
  const [runs, setRuns] = React.useState<CronRunDTO[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const alive = React.useRef(true);

  const load = React.useCallback(() => {
    gql<{ cronRuns: CronRunDTO[] }>(RUNS, { jobId })
      .then((d) => {
        if (!alive.current) return;
        setRuns(d.cronRuns);
        setError(null);
      })
      .catch((e: unknown) => {
        if (alive.current) {
          setError(e instanceof Error ? e.message : t("loadFailed"));
        }
      });
  }, [jobId, t]);

  React.useEffect(() => {
    alive.current = true;
    load();
    const timer = setInterval(() => {
      if (!document.hidden) load();
    }, POLL_MS);
    return () => {
      alive.current = false;
      clearInterval(timer);
    };
  }, [load]);

  if (error) return <p className="text-xs text-destructive">{error}</p>;
  if (!runs) {
    return (
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="size-3 animate-spin" />
        {t("loading")}
      </p>
    );
  }
  if (runs.length === 0) {
    return <p className="text-xs text-muted-foreground">{t("empty")}</p>;
  }
  return (
    <div className="space-y-2">
      {runs.map((run) => (
        <RunRow
          key={run.id}
          run={run}
          canManage={canManage}
          onChanged={load}
          onRunNow={onRunNow}
          runningNow={runningNow}
        />
      ))}
    </div>
  );
}
