"use client";

import * as React from "react";
import { ArrowUpCircle } from "lucide-react";
import Link from "@/components/ui/link";
import {
  TimeSeriesChart,
  type ChartMarker,
  type ChartSeriesDef,
} from "@/components/monitoring/time-series-chart";
import { MonitoringGraphic } from "@/components/monitoring/monitoring-graphic";
import { NotRunningGraphic } from "@/components/apps/not-running-graphic";
import { EmptyState } from "@/components/shared/empty-state";
import {
  WindowSelector,
  LiveStatusLine,
  fmtClock,
  mergeSamples,
  WINDOWS,
  pollIntervalFor,
  STALE_AFTER_MS,
} from "@/components/monitoring/dashboard-parts";
import {
  METRICS,
  MetricDetail,
  MetricTabs,
  type Metric,
  type Readings,
} from "@/components/monitoring/metric-panel";
import {
  containerHeadline,
  containerStats,
  formatReading,
  readings as toReadings,
  VALUE,
  type ContainerSample,
  type Limits,
} from "@/components/monitoring/container-readings";
import {
  ServiceList,
  type ServiceInstance,
} from "@/components/monitoring/service-list";
import { gqlAction } from "@/lib/graphql-client";
import type { ResourceLimits } from "@/lib/types/container";

interface ContainerLive extends ContainerSample {
  unsupported: boolean;
  instances: ServiceInstance[];
  unavailable?: string[];
}

const SAMPLE_FIELDS = `online ts cpu memUsed memLimit memPct netRx netTx blockRead blockWrite pids running containers hostCores`;
const HISTORY_FIELDS = `${SAMPLE_FIELDS} members { server cpu memUsed }`;
const LIVE_FIELDS = `${SAMPLE_FIELDS} unsupported unavailable instances { name service replica server running cpu memUsed state health restartCount }`;

// The total keeps the metric's colour; each server takes the next one.
const MEMBER_COLORS = [2, 3, 4, 5].map((n) => `var(--chart-${n})`);

function seriesFor(m: Metric, servers: string[]): ChartSeriesDef[] {
  if (m === "disk")
    return [
      { key: "bread", label: "Read", color: METRICS.disk.color },
      { key: "bwrite", label: "Written", color: "var(--chart-1)" },
    ];
  if (m === "network")
    return [
      { key: "rx", label: "Received", color: METRICS.network.color },
      { key: "tx", label: "Sent", color: "var(--chart-1)" },
    ];
  const key = m === "cpu" ? "cpu" : "mem";
  const split = servers.length > 1;
  return [
    {
      key,
      label: split ? "Total" : METRICS[m].label,
      color: METRICS[m].color,
      fill: true,
    },
    ...(split ? servers : []).map((server, i) => ({
      key: `${key}:${server}`,
      label: server,
      color: MEMBER_COLORS[i % MEMBER_COLORS.length],
    })),
  ];
}

// One app's or database's usage, shaped like the server Monitoring: four tabs, one chart, its services.
export function ContainerMonitoringDashboard({
  kind,
  id,
  initialHistory,
  resources,
  diskAction,
  limitsHref,
}: {
  kind: "app" | "database";
  id: string;
  initialHistory: ContainerSample[];
  resources: ResourceLimits | null;
  diskAction?: React.ReactNode;
  limitsHref?: string;
}) {
  const noun = kind === "app" ? "app" : "database";
  const metricsField = kind === "app" ? "appMetrics" : "databaseMetrics";
  const historyField =
    kind === "app" ? "appMetricsHistory" : "databaseMetricsHistory";
  const markersField =
    kind === "app" ? "appMetricsMarkers" : "databaseMetricsMarkers";
  const idArg = kind === "app" ? "appId" : "databaseId";

  const cpuMilli = resources?.cpuMilli ?? null;
  const memoryMb = resources?.memoryMb ?? null;
  const limits = React.useMemo<Limits>(
    () => ({
      cpuCores: cpuMilli != null ? cpuMilli / 1000 : null,
      memoryMb,
    }),
    [cpuMilli, memoryMb],
  );

  const [windowMs, setWindowMs] = React.useState<number>(WINDOWS[0].ms);
  const [metric, setMetric] = React.useState<Metric>("cpu");
  const [samples, setSamples] = React.useState<ContainerSample[]>(() =>
    initialHistory.filter((s) => s.online),
  );
  const [last, setLast] = React.useState<ContainerLive | null>(null);
  const [markers, setMarkers] = React.useState<ChartMarker[]>([]);
  const [now, setNow] = React.useState<number>(() => Date.now());
  const pollMs = React.useMemo(
    () => pollIntervalFor(samples.map((x) => x.ts)),
    [samples],
  );

  React.useEffect(() => {
    let active = true;
    let busy = false;

    const read = async () => {
      setNow(Date.now());
      if (busy) return;
      busy = true;
      try {
        const res = await gqlAction<
          Record<
            string,
            ContainerLive | ContainerSample[] | ChartMarker[] | null
          >,
          {
            live: ContainerLive | null;
            history: ContainerSample[];
            markers: ChartMarker[];
          }
        >(
          `query Metrics($id: String!) {
            ${metricsField}(${idArg}: $id) { ${LIVE_FIELDS} }
            ${historyField}(${idArg}: $id) { ${HISTORY_FIELDS} }
            ${markersField}(${idArg}: $id) { ts label }
          }`,
          { id },
          (d) => ({
            live: (d[metricsField] as ContainerLive | null) ?? null,
            history: (d[historyField] as ContainerSample[]) ?? [],
            markers: (d[markersField] as ChartMarker[] | undefined) ?? [],
          }),
        );
        if (!active || !res.ok || !res.data) return;
        setLast(res.data.live);
        const marked = res.data.markers;
        setMarkers((prev) =>
          prev.length === marked.length && prev.at(-1)?.ts === marked.at(-1)?.ts
            ? prev
            : marked,
        );
        if (res.data.history.length === 0) return;
        const fresh = res.data.history.filter((s) => s.online);
        setSamples((prev) => {
          const merged = mergeSamples(prev, fresh);
          if (
            merged.length === prev.length &&
            merged.at(-1)?.ts === prev.at(-1)?.ts
          ) {
            return prev;
          }
          return merged;
        });
      } finally {
        busy = false;
      }
    };

    void read();
    const iv = setInterval(read, pollMs);
    const onWake = () => {
      if (document.visibilityState !== "hidden") void read();
    };
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("focus", onWake);
    window.addEventListener("pageshow", onWake);
    return () => {
      active = false;
      clearInterval(iv);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("focus", onWake);
      window.removeEventListener("pageshow", onWake);
    };
  }, [id, metricsField, historyField, markersField, idArg, pollMs]);

  const all = React.useMemo(
    () => toReadings(samples, limits),
    [samples, limits],
  );
  const cur = samples[samples.length - 1] ?? null;
  const reading = all[all.length - 1] ?? null;
  const inWindow = React.useMemo(() => {
    const from = (cur?.ts ?? 0) - windowMs;
    return all.filter((r) => r.ts >= from);
  }, [all, cur, windowMs]);

  const points = React.useMemo(
    () =>
      all.map((r) => {
        const values: Record<string, number> = {
          cpu: r.cpu,
          mem: r.mem,
          rx: r.rx,
          tx: r.tx,
          bread: r.read,
          bwrite: r.write,
        };
        for (const m of r.members) {
          values[`cpu:${m.server}`] = m.cpu;
          values[`mem:${m.server}`] = m.mem;
        }
        return { ts: r.ts, values };
      }),
    [all],
  );
  const servers = React.useMemo(
    () => [...new Set(all.flatMap((r) => r.members.map((m) => m.server)))],
    [all],
  );

  const tabs: Readings | null = reading
    ? {
        cpu: tab("cpu"),
        memory: tab("memory"),
        disk: tab("disk"),
        network: tab("network"),
      }
    : null;
  function tab(m: Metric) {
    return {
      value: formatReading(m, reading!),
      trend: inWindow.map(VALUE[m]),
    };
  }

  const stale =
    Boolean(last && !last.online) ||
    (cur ? now - cur.ts > STALE_AFTER_MS : false);
  const latest = last ?? cur;
  const nothingRunning = Boolean(
    latest && latest.containers > 0 && latest.running === 0,
  );

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      {cur ? (
        <LiveStatusLine stale={stale} asOf={cur.ts} />
      ) : (
        <span className="text-xs text-muted-foreground">Live usage</span>
      )}
      {cur && <WindowSelector windowMs={windowMs} onChange={setWindowMs} />}
    </div>
  );

  let body: React.ReactNode;
  if (last?.unsupported) {
    body = (
      <EmptyState
        icon={ArrowUpCircle}
        title="Update the agent"
        description={`The agent on this ${noun}'s server is too old to report its usage. Update the agent on that server (Servers → the server → update) to enable this tab.`}
      />
    );
  } else if (!cur || !reading) {
    if (last && !last.online) {
      body = (
        <EmptyState
          graphic={<MonitoringGraphic />}
          title="No metrics yet"
          docs="monitoring.overview"
          description={`Nothing has arrived for this ${noun}. Metrics appear as soon as its server starts reporting - check that server on the Servers page if this persists.`}
        />
      );
    } else if (last && last.running === 0) {
      body = <NotRunning noun={noun} />;
    } else {
      body = (
        <EmptyState
          graphic={<MonitoringGraphic />}
          title="Collecting"
          description="Waiting for the first measurement to arrive from this server."
        />
      );
    }
  } else if (nothingRunning) {
    body = <NotRunning noun={noun} />;
  } else {
    const services = last?.instances ?? [];
    body = (
      <>
        {(last?.unavailable?.length ?? 0) > 0 && (
          <p className="text-xs text-[var(--warning)]">
            No readings from {last!.unavailable!.join(", ")} right now, so the
            totals leave {last!.unavailable!.length === 1 ? "it" : "them"} out.
          </p>
        )}
        <MetricTabs active={metric} onSelect={setMetric} readings={tabs} />
        <MetricDetail
          metric={metric}
          headline={containerHeadline(metric, cur, reading, limits)}
          stats={containerStats(metric, inWindow, cur, limits).map((s) => [
            s.label,
            s.limit && limitsHref ? (
              <>
                {s.value}
                <Link
                  href={limitsHref}
                  className="ml-2 align-middle text-xs font-normal text-muted-foreground underline decoration-border underline-offset-4 transition-colors hover:text-foreground"
                >
                  Change
                </Link>
              </>
            ) : (
              s.value
            ),
          ])}
          action={metric === "disk" ? diskAction : undefined}
          chart={
            <TimeSeriesChart
              key={metric}
              height={240}
              unit={
                metric === "cpu" || metric === "memory"
                  ? "percent"
                  : "bytesPerSec"
              }
              windowMs={windowMs}
              points={points}
              series={seriesFor(metric, servers)}
              markers={markers}
              ariaLabel={`${METRICS[metric].label} over time`}
            />
          }
        >
          {markers.length > 0 && (
            <ul className="space-y-1 text-xs text-muted-foreground">
              {markers.map((m) => (
                <li key={`${m.ts}:${m.label}`} className="flex gap-2">
                  <span className="shrink-0 tabular-nums">
                    {fmtClock(m.ts)}
                  </span>
                  <span>{m.label}</span>
                </li>
              ))}
            </ul>
          )}
        </MetricDetail>
        {services.length > 1 && (metric === "cpu" || metric === "memory") && (
          <div className="pt-3">
            <ServiceList
              instances={services}
              metric={metric}
              coresEach={limits.cpuCores ?? cur.hostCores}
            />
          </div>
        )}
      </>
    );
  }

  return (
    <div className="space-y-5">
      {header}
      {body}
    </div>
  );
}

function NotRunning({ noun }: { noun: string }) {
  return (
    <EmptyState
      graphic={<NotRunningGraphic />}
      title="Not running"
      description={`This ${noun} isn't running, so there's nothing to measure. Start it to see live resource usage here.`}
    />
  );
}
