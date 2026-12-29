"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { Ban, Clock } from "lucide-react";
import { gql, gqlAction } from "@/lib/graphql-client";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/shared/copy-button";
import { DownloadButton } from "@/components/shared/download-button";
import {
  LogLines,
  LogLinesNoMatch,
  LogLinesSkeleton,
  LogRow,
} from "@/components/shared/log-line-row";
import {
  LogSearch,
  LogLevelFilter,
  useLogFilters,
  BUILD_LEVELS,
} from "@/components/logs/log-filters";
import { CapabilityTip, useAppCan } from "@/components/apps/app-capabilities";
import { BuildPhaseBar } from "@/components/apps/build-phase-bar";
import { Ping } from "@/components/motion/loops";
import { useCooldown } from "@/components/shared/live-state";
import { usePoll } from "@/components/shared/use-poll";
import {
  isDeploymentLive,
  waitOf,
  type DeployWait,
} from "@/lib/apps/deployment-status";
import { stripAnsi } from "@/lib/logs/ansi";
import { levelLabelPadded } from "@/lib/logs/log-levels";
import { useHydrated } from "@/components/shared/use-hydrated";
import { formatClockTime } from "@/lib/utils";
import type {
  DeploymentStatus,
  LogLevel,
  LogLine,
} from "@/lib/types/deployment";

const POLL_MS = 500;
const BOTTOM_THRESHOLD = 24;
// Copy and Download keep the whole log; the pane draws its tail.
const MAX_RENDER_LINES = 5_000;

const DEPLOYMENT_LOGS_QUERY = /* GraphQL */ `
  query DeploymentLogs($id: ID!, $after: Int!) {
    deployment(id: $id) {
      status
      queuePosition
      waitUntil
      waitReason
      startedAt
      buildDurationMs
      logs(after: $after) {
        ts
        level
        text
      }
    }
  }
`;

type LogsResponse = {
  deployment: {
    status: DeploymentStatus;
    queuePosition: number | null;
    waitUntil: string | null;
    waitReason: string | null;
    startedAt: string | null;
    buildDurationMs: number | null;
    logs: LogLine[];
  } | null;
};

export function BuildLogStream({
  deploymentId,
  initialLogs,
  initialStatus,
  initialQueuePosition = null,
  initialWait = null,
  initialStartedAt = null,
  initialBuildDurationMs = null,
  levelFilter,
}: {
  deploymentId: string;
  initialLogs: LogLine[];
  initialStatus: DeploymentStatus;
  initialQueuePosition?: number | null;
  initialWait?: DeployWait | null;
  initialStartedAt?: string | null;
  initialBuildDurationMs?: number | null;
  // A new object sets the Level filter from outside, e.g. a warnings badge.
  levelFilter?: { levels: LogLevel[] };
}) {
  const t = useTranslations("deployments.buildLog");
  const hydrated = useHydrated();
  const ts = useTranslations("shared");
  const [logs, setLogs] = React.useState<LogLine[]>([]);
  const [status, setStatus] = React.useState<DeploymentStatus>(initialStatus);
  const [queuePosition, setQueuePosition] = React.useState<number | null>(
    initialQueuePosition,
  );
  const [wait, setWait] = React.useState(initialWait);
  const [startedAt, setStartedAt] = React.useState(initialStartedAt);
  const [buildDurationMs, setBuildDurationMs] = React.useState(
    initialBuildDurationMs,
  );
  const [follow, setFollow] = React.useState(true);

  const scrollRef = React.useRef<HTMLDivElement>(null);
  const programmaticScroll = React.useRef(false);

  const live = isDeploymentLive(status);
  const canStop = useAppCan("deploy_apps");

  const router = useRouter();
  const [stopping, startStop] = React.useTransition();
  const lastSyncedStatus = React.useRef<DeploymentStatus>(initialStatus);

  function stopBuild() {
    startStop(async () => {
      const res = await gqlAction<{ cancelDeployment: boolean }, boolean>(
        `mutation ($id: ID!) { cancelDeployment(id: $id) }`,
        { id: deploymentId },
        (d) => d.cancelDeployment,
      );
      if (res.ok) {
        if (res.data) toast.success(t("stopped"));
        else toast.info(t("alreadyFinished"));
        router.refresh();
      } else toast.error(res.error);
    });
  }

  // How many lines are held, so each poll asks only for the ones after them.
  const received = React.useRef(initialLogs.length);

  React.useEffect(() => {
    received.current = initialLogs.length;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLogs(initialLogs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deploymentId]);

  // Read once, then follow while live; the read after it ends picks up the last lines.
  usePoll(
    async (signal) => {
      const after = received.current;
      const data = await gql<LogsResponse>(
        DEPLOYMENT_LOGS_QUERY,
        { id: deploymentId, after },
        signal,
      ).catch(() => null);
      if (!data?.deployment) return live;
      const fresh = data.deployment.logs;
      if (fresh.length > 0 && received.current === after) {
        received.current = after + fresh.length;
        setLogs((prev) => prev.concat(fresh));
      }
      setStatus(data.deployment.status);
      setQueuePosition(data.deployment.queuePosition ?? null);
      setWait(waitOf(data.deployment));
      setStartedAt(data.deployment.startedAt ?? null);
      setBuildDurationMs(data.deployment.buildDurationMs ?? null);
      if (data.deployment.status !== lastSyncedStatus.current) {
        lastSyncedStatus.current = data.deployment.status;
        router.refresh();
      }
      return live;
    },
    POLL_MS,
    { key: `${deploymentId}:${live}` },
  );

  React.useEffect(() => {
    if (!follow) return;
    const el = scrollRef.current;
    if (!el) return;
    programmaticScroll.current = true;
    el.scrollTop = el.scrollHeight;
  }, [logs, follow]);

  function onScroll() {
    const el = scrollRef.current;
    if (!el) return;
    if (programmaticScroll.current) {
      programmaticScroll.current = false;
      return;
    }
    const atBottom =
      el.scrollHeight - el.scrollTop - el.clientHeight < BOTTOM_THRESHOLD;
    setFollow(atBottom);
  }

  const filters = useLogFilters(logs, BUILD_LEVELS);
  const hidden = Math.max(0, filters.shown.length - MAX_RENDER_LINES);
  const [appliedFilter, setAppliedFilter] = React.useState(levelFilter);
  if (levelFilter !== appliedFilter) {
    setAppliedFilter(levelFilter);
    if (levelFilter)
      filters.setState((s) => ({ ...s, levels: levelFilter.levels }));
  }

  const shown = filters.shown;
  const logText = React.useCallback(
    () =>
      shown
        .map(
          (l) =>
            `[${formatClockTime(l.ts, { local: true })}] ${levelLabelPadded(l.level)} ${stripAnsi(l.text)}`,
        )
        .join("\n"),
    [shown],
  );

  return (
    <div className="space-y-2">
      {status === "queued" && wait ? (
        <WaitingBanner wait={wait} />
      ) : (
        status === "queued" &&
        logs.length === 0 && <QueuedBanner position={queuePosition} />
      )}
      <BuildPhaseBar
        logs={logs}
        status={status}
        startedAt={startedAt}
        buildDurationMs={buildDurationMs}
      />
      <div className="mt-4 overflow-hidden rounded-xl border border-border bg-terminal">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
          <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
            {t("lines", { count: logs.length })}
            {live && (
              <span className="flex items-center gap-1.5 text-[var(--warning)]">
                <span className="relative flex size-2">
                  <Ping className="bg-[var(--warning)]" />
                  <span className="relative inline-flex size-2 rounded-full bg-[var(--warning)]" />
                </span>
                {status === "queued" ? ts("status.queued") : t("live")}
              </span>
            )}
          </span>

          <LogSearch
            value={filters.state.q}
            onChange={(q) => filters.setState((s) => ({ ...s, q }))}
            className="basis-full sm:basis-auto"
          />
          <LogLevelFilter
            facet={filters.facet}
            values={filters.state.levels}
            counts={filters.counts}
            onChange={(levels) => filters.setState((s) => ({ ...s, levels }))}
          />

          <div className="ml-auto flex shrink-0 items-center gap-2">
            {live && (
              <CapabilityTip cap="deploy_apps">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={stopBuild}
                  disabled={stopping || !canStop}
                  className="h-9 border-destructive/40 text-destructive hover:bg-destructive-wash-strong hover:text-destructive"
                >
                  <Ban />
                  {stopping ? ts("status.stopping") : t("stop")}
                </Button>
              </CapabilityTip>
            )}
            <CopyButton value={logText} label={t("copy")} className="h-9" />
            <DownloadButton
              value={logText}
              filename={`build-${deploymentId}.log`}
              label={ts("download")}
              className="h-9"
            />
          </div>
        </div>
        <LogLines ref={scrollRef} onScroll={onScroll} className="h-120 text-xs">
          {hidden > 0 && (
            <p className="px-3 py-1 text-zinc-500">
              {t("hiddenLines", { count: hidden })}
            </p>
          )}
          {filters.shown.slice(hidden).map((l, i) => (
            <LogRow
              key={hidden + i}
              level={l.level}
              text={l.text}
              time={formatClockTime(l.ts, { local: hydrated })}
              highlight={filters.highlight}
            />
          ))}

          {logs.length === 0 && live ? <LogLinesSkeleton /> : null}

          {logs.length > 0 && filters.shown.length === 0 ? (
            <LogLinesNoMatch />
          ) : null}
        </LogLines>
      </div>
    </div>
  );
}

function QueueBanner({
  title,
  line,
  chip,
}: {
  title: string;
  line: string;
  chip: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-warning/40 bg-warning-wash-strong px-4 py-3">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-warning-wash text-[var(--warning)]">
        <Clock className="size-4" />
      </span>
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-medium text-foreground">{title}</p>
        <p className="mt-1 text-muted-foreground">{line}</p>
      </div>
      {chip != null && (
        <span className="shrink-0 rounded-xl border border-warning/40 bg-warning-wash px-2.5 py-1 text-xs font-medium text-[var(--warning)] tabular-nums">
          {chip}
        </span>
      )}
    </div>
  );
}

function QueuedBanner({ position }: { position: number | null }) {
  const t = useTranslations("deployments.buildLog.queue");
  const ahead = position == null ? 0 : position - 1;
  return (
    <QueueBanner
      title={t("title")}
      line={
        position == null
          ? t("noPosition")
          : ahead === 0
            ? t("next")
            : t("ahead", { count: ahead })
      }
      chip={position == null ? null : t("position", { position })}
    />
  );
}

// GitHub held it up: the queue starts it again by itself, and Stop build drops it.
function WaitingBanner({ wait }: { wait: DeployWait }) {
  const t = useTranslations("deployments.buildLog.waiting");
  const left = useCooldown(wait.until);
  return (
    <QueueBanner
      title={t("title")}
      line={t("line", { reason: wait.reason ?? t("reason") })}
      chip={
        <span suppressHydrationWarning>
          {left ? t("startsIn", { time: left }) : t("starting")}
        </span>
      }
    />
  );
}
