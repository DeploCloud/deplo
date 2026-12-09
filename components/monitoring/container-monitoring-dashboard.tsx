"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import {
  TimeSeriesChart,
  type ChartMarker,
  type ChartSeriesDef,
} from "@/components/monitoring/time-series-chart";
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
import { MetricsNotRunningArt } from "@/components/art/apps";
import {
  CollectingArt,
  NoMetricsYetArt,
  UpdateAgentArt,
} from "@/components/art/team";
import { useFormats } from "@/lib/i18n/format";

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

function seriesFor(
  t: ReturnType<typeof useTranslations<"monitoring">>,
  m: Metric,
  servers: string[],
): ChartSeriesDef[] {
  if (m === "disk")
    return [
      {
        key: "bread",
        label: t("readings.stats.read"),
        color: METRICS.disk.color,
      },
      {
        key: "bwrite",
        label: t("readings.stats.written"),
        color: "var(--chart-1)",
      },
    ];
  if (m === "network")
    return [
      {
        key: "rx",
        label: t("metrics.received"),
        color: METRICS.network.color,
      },
      { key: "tx", label: t("metrics.sent"), color: "var(--chart-1)" },
    ];
  const key = m === "cpu" ? "cpu" : "mem";
  const split = servers.length > 1;
  return [
    {
      key,
      label: split ? t("readings.stats.total") : t(`metrics.${m}`),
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
  const t = useTranslations("monitoring");
  const tr = useTranslations("monitoring.readings");
  const tc = useTranslations("common");
  const f = useFormats();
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
          `query Metrics($id: ID!) {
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
      value: formatReading(f, m, reading!),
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
        <span className="text-xs text-muted-foreground">
          {t("container.liveUsage")}
        </span>
      )}
      {cur && <WindowSelector windowMs={windowMs} onChange={setWindowMs} />}
    </div>
  );

  let body: React.ReactNode;
  if (last?.unsupported) {
    body = (
      <EmptyState
        graphic={<UpdateAgentArt />}
        title={t("container.unsupportedTitle")}
        description={t("container.unsupported", { kind })}
      />
    );
  } else if (!cur || !reading) {
    if (last && !last.online) {
      body = (
        <EmptyState
          graphic={<NoMetricsYetArt />}
          title={t("container.noMetricsTitle")}
          docs="monitoring.overview"
          description={t("container.noMetrics", { kind })}
        />
      );
    } else if (last && last.running === 0) {
      body = <NotRunning kind={kind} />;
    } else {
      body = (
        <EmptyState
          graphic={<CollectingArt />}
          title={t("container.collectingTitle")}
          description={t("container.collecting")}
        />
      );
    }
  } else if (nothingRunning) {
    body = <NotRunning kind={kind} />;
  } else {
    const services = last?.instances ?? [];
    body = (
      <>
        {(last?.unavailable?.length ?? 0) > 0 && (
          <p className="text-xs text-[var(--warning)]">
            {t("container.unavailable", {
              names: f.list(last!.unavailable!),
              count: last!.unavailable!.length,
            })}
          </p>
        )}
        <MetricTabs active={metric} onSelect={setMetric} readings={tabs} />
        <MetricDetail
          metric={metric}
          headline={containerHeadline(tr, f, metric, cur, reading, limits)}
          stats={containerStats(tr, f, metric, inWindow, cur, limits).map(
            (s) => [
              s.label,
              s.limit && limitsHref ? (
                <>
                  {s.value}
                  <Link
                    href={limitsHref}
                    className="ml-2 align-middle text-xs font-normal text-muted-foreground underline decoration-border underline-offset-4 transition-colors hover:text-foreground"
                  >
                    {tc("change")}
                  </Link>
                </>
              ) : (
                s.value
              ),
            ],
          )}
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
              series={seriesFor(t, metric, servers)}
              markers={markers}
              ariaLabel={t("metrics.overTime", {
                label: t(`metrics.${metric}`),
              })}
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

function NotRunning({ kind }: { kind: "app" | "database" }) {
  const t = useTranslations("monitoring.container");
  return (
    <EmptyState
      graphic={<MetricsNotRunningArt />}
      title={t("notRunningTitle")}
      description={t("notRunning", { kind })}
    />
  );
}
