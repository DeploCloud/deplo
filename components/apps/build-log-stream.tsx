"use client";

import * as React from "react";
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
import { BuildPhaseBar } from "@/components/apps/build-phase-bar";
import { useCooldown } from "@/components/shared/live-state";
import {
  isDeploymentLive,
  waitOf,
  type DeployWait,
} from "@/lib/deployment-status";
import { stripAnsi } from "@/lib/ansi";
import { levelLabelPadded } from "@/lib/log-levels";
import { formatClockTime } from "@/lib/utils";
import type {
  DeploymentStatus,
  LogLevel,
  LogLine,
} from "@/lib/types/deployment";

const POLL_MS = 500;
const BOTTOM_THRESHOLD = 24;

const DEPLOYMENT_LOGS_QUERY = /* GraphQL */ `
  query DeploymentLogs($id: String!, $after: Int!) {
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

  const router = useRouter();
  const [stopping, startStop] = React.useTransition();
  const lastSyncedStatus = React.useRef<DeploymentStatus>(initialStatus);

  function stopBuild() {
    startStop(async () => {
      const res = await gqlAction<{ cancelDeployment: boolean }, boolean>(
        `mutation ($id: String!) { cancelDeployment(id: $id) }`,
        { id: deploymentId },
        (d) => d.cancelDeployment,
      );
      if (res.ok) {
        if (res.data) toast.success("Build stopped");
        else toast.info("This build already finished");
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

  React.useEffect(() => {
    let cancelled = false;
    let busy = false;
    const controller = new AbortController();

    async function tick() {
      if (busy) return;
      busy = true;
      try {
        const after = received.current;
        const data = await gql<LogsResponse>(
          DEPLOYMENT_LOGS_QUERY,
          { id: deploymentId, after },
          controller.signal,
        );
        if (cancelled || !data.deployment) return;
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
      } catch {
      } finally {
        busy = false;
      }
    }

    tick();
    const timer = live ? setInterval(tick, POLL_MS) : null;
    return () => {
      cancelled = true;
      controller.abort();
      if (timer) clearInterval(timer);
    };
  }, [deploymentId, live, router]);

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
            `[${formatClockTime(l.ts)}] ${levelLabelPadded(l.level)} ${stripAnsi(l.text)}`,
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
            {logs.length === 1 ? "1 line" : `${logs.length} lines`}
            {live && (
              <span className="flex items-center gap-1.5 text-[var(--warning)]">
                <span className="relative flex size-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--warning)] opacity-60" />
                  <span className="relative inline-flex size-2 rounded-full bg-[var(--warning)]" />
                </span>
                {status === "queued" ? "Queued" : "Live"}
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
              <Button
                variant="outline"
                size="sm"
                onClick={stopBuild}
                disabled={stopping}
                className="h-9 border-destructive/40 text-destructive hover:bg-destructive-wash-strong hover:text-destructive"
              >
                <Ban />
                {stopping ? "Stopping" : "Stop build"}
              </Button>
            )}
            <CopyButton value={logText} label="Copy logs" className="h-9" />
            <DownloadButton
              value={logText}
              filename={`build-${deploymentId}.log`}
              label="Download"
              className="h-9"
            />
          </div>
        </div>
        <LogLines ref={scrollRef} onScroll={onScroll} className="h-120 text-xs">
          {filters.shown.map((l, i) => (
            <LogRow
              key={i}
              level={l.level}
              text={l.text}
              time={formatClockTime(l.ts)}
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
  const ahead = position == null ? 0 : position - 1;
  return (
    <QueueBanner
      title="This deployment is queued"
      line={
        position == null
          ? "Waiting for a free build slot on its server."
          : ahead === 0
            ? "Next in line. The build starts as soon as a slot frees up."
            : ahead === 1
              ? "It starts once the build ahead of it finishes."
              : `It starts once the ${ahead} builds ahead of it finish.`
      }
      chip={position == null ? null : `#${position} in queue`}
    />
  );
}

// GitHub held it up: the queue starts it again by itself, and Stop build drops it.
function WaitingBanner({ wait }: { wait: DeployWait }) {
  const left = useCooldown(wait.until);
  return (
    <QueueBanner
      title="Waiting for GitHub"
      line={`${wait.reason ?? "GitHub is holding this deployment up."} This deployment starts by itself.`}
      chip={
        <span suppressHydrationWarning>
          {left ? `Starts in ${left}` : "Starting"}
        </span>
      }
    />
  );
}
