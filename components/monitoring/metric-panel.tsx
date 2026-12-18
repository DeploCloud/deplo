"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import {
  ArrowDownUp,
  Cpu,
  HardDrive,
  MemoryStick,
  type LucideIcon,
} from "lucide-react";
import { Sparkline } from "@/components/monitoring/sparkline";
import { SlidingButtonGroup } from "@/components/ui/sliding-button-group";
import { Bone } from "@/components/ui/skeleton";
import type { ServerMetrics } from "@/lib/data/monitoring";
import { cn } from "@/lib/utils";
import type { ReadingWords } from "./container-readings";
import type { Formats } from "@/lib/i18n/format";

export type Metric = "cpu" | "memory" | "disk" | "network";

// Labels in monitoring.metrics.
export const METRICS: Record<Metric, { icon: LucideIcon; color: string }> = {
  cpu: { icon: Cpu, color: "var(--chart-1)" },
  memory: { icon: MemoryStick, color: "var(--violet)" },
  disk: { icon: HardDrive, color: "var(--chart-4)" },
  network: { icon: ArrowDownUp, color: "var(--chart-5)" },
};

const ORDER = Object.keys(METRICS) as Metric[];

// `label` is a key of monitoring.metrics.
export const METRIC_SERIES: Record<
  Metric,
  {
    key: string;
    label: "cpu" | "memory" | "disk" | "received" | "sent";
    color: string;
    fill?: boolean;
  }[]
> = {
  cpu: [{ key: "cpu", label: "cpu", color: METRICS.cpu.color, fill: true }],
  memory: [
    { key: "mem", label: "memory", color: METRICS.memory.color, fill: true },
  ],
  disk: [{ key: "disk", label: "disk", color: METRICS.disk.color, fill: true }],
  network: [
    { key: "rx", label: "received", color: METRICS.network.color },
    { key: "tx", label: "sent", color: "var(--chart-1)" },
  ],
};

const pct = (v: number) => `${Math.round(v)}%`;
const rate = (f: Formats, v: number) => `${f.size(v)}/s`;

export function metricValue(m: Metric, s: ServerMetrics): number {
  if (m === "cpu") return s.cpu;
  if (m === "memory") return s.memPct;
  if (m === "disk") return s.diskPct;
  return s.netRx + s.netTx;
}

export function formatMetric(f: Formats, m: Metric, v: number): string {
  return m === "network" ? rate(f, v) : pct(v);
}

export function MetricIcon({
  metric,
  className,
}: {
  metric: Metric;
  className?: string;
}) {
  const { icon: Icon, color } = METRICS[metric];
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-6 shrink-0 place-items-center rounded-md text-white",
        className,
      )}
      style={{ background: color }}
    >
      <Icon className="size-3.5" strokeWidth={2.25} />
    </span>
  );
}

/** A tab's number now and its trend over the window. */
export type Readings = Record<Metric, { value: string; trend: number[] }>;

export function serverReadings(
  f: Formats,
  samples: ServerMetrics[],
): Readings | null {
  const cur = samples[samples.length - 1];
  if (!cur) return null;
  const of = (m: Metric) => ({
    value: formatMetric(f, m, metricValue(m, cur)),
    trend: samples.map((s) => metricValue(m, s)),
  });
  return {
    cpu: of("cpu"),
    memory: of("memory"),
    disk: of("disk"),
    network: of("network"),
  };
}

// The four numbers are the chart's tabs: one chart, the metric you picked. Null readings draw the skeleton.
export function MetricTabs({
  active,
  onSelect,
  readings,
}: {
  active: Metric;
  onSelect: (m: Metric) => void;
  readings: Readings | null;
}) {
  const t = useTranslations("monitoring.metrics");
  const loading = readings === null;
  return (
    <SlidingButtonGroup
      aria-label={t("tabs")}
      className="grid grid-cols-2 gap-1 rounded-xl p-1 lg:grid-cols-4"
      indicatorClassName="bg-[color-mix(in_srgb,var(--secondary)_50%,var(--background))]"
    >
      {ORDER.map((m) => (
        <button
          key={m}
          type="button"
          aria-pressed={m === active}
          onClick={() => onSelect(m)}
          className="flex cursor-pointer flex-col gap-3 rounded-md px-4 pt-3.5 pb-3 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <span className="flex items-center gap-2.5 text-sm font-medium">
            <MetricIcon metric={m} />
            {t(m)}
          </span>
          <span className="flex items-end justify-between gap-3">
            <Bone loading={loading}>
              <span className="text-[26px] leading-none font-semibold tracking-tight tabular-nums">
                {readings?.[m].value ?? "12%"}
              </span>
            </Bone>
            {readings && (
              <Sparkline
                values={readings[m].trend}
                width={96}
                height={28}
                color={METRICS[m].color}
                ariaLabel={t("trend", { label: t(m) })}
                className="hidden sm:block"
              />
            )}
          </span>
        </button>
      ))}
    </SlidingButtonGroup>
  );
}

export function serverHeadline(
  t: ReadingWords,
  f: Formats,
  m: Metric,
  cur: ServerMetrics,
): [string, string] {
  if (m === "cpu")
    return [pct(cur.cpu), t("busyAcross", { count: cur.cpuCores })];
  if (m === "memory")
    return [
      f.size(cur.memUsed),
      t("memoryServer", { of: f.size(cur.memTotal) }),
    ];
  if (m === "disk")
    return [
      f.size(cur.diskUsed),
      t("memoryServer", { of: f.size(cur.diskTotal) }),
    ];
  return [rate(f, cur.netRx), t("networkRate", { rate: rate(f, cur.netTx) })];
}

export function serverStats(
  t: ReadingWords,
  f: Formats,
  m: Metric,
  window: ServerMetrics[],
): [string, string][] {
  const cur = window[window.length - 1];
  const of = (pick: (s: ServerMetrics) => number) => window.map(pick);
  const peak = (xs: number[]) => Math.max(...xs);
  if (m === "cpu") {
    const cpu = of((s) => s.cpu);
    const avg = cpu.reduce((a, b) => a + b, 0) / cpu.length;
    return [
      [t("stats.average"), pct(avg)],
      [t("stats.highest"), pct(peak(cpu))],
      [t("stats.cores"), String(cur.cpuCores)],
    ];
  }
  if (m === "memory")
    return [
      [t("stats.used"), f.size(cur.memUsed)],
      [t("stats.free"), f.size(cur.memTotal - cur.memUsed)],
      [t("stats.highest"), pct(peak(of((s) => s.memPct)))],
    ];
  if (m === "disk")
    return [
      [t("stats.used"), f.size(cur.diskUsed)],
      [t("stats.free"), f.size(cur.diskTotal - cur.diskUsed)],
      [t("stats.total"), f.size(cur.diskTotal)],
    ];
  return [
    [t("stats.received"), rate(f, cur.netRx)],
    [t("stats.sent"), rate(f, cur.netTx)],
    [t("stats.highest"), rate(f, peak(of((s) => s.netRx + s.netTx)))],
  ];
}

/** What the chart is about, in one line above it. */
export function MetricHeadline({
  headline: [lead, rest],
  children,
}: {
  headline: [string, string];
  children?: React.ReactNode;
}) {
  return (
    <p className="text-sm">
      <span className="font-medium tabular-nums">{lead}</span>{" "}
      <span className="text-muted-foreground">{rest}</span>
      {children}
    </p>
  );
}

// The headline (unless the chart draws its own), the chart, and three numbers under it.
export function MetricDetail({
  metric,
  headline,
  stats,
  chart,
  action,
  showStats = true,
  children,
}: {
  metric: Metric;
  headline: [string, string] | null;
  stats: [string, React.ReactNode][];
  chart: React.ReactNode;
  action?: React.ReactNode;
  showStats?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div className="space-y-4">
      {headline && <MetricHeadline headline={headline} />}
      {chart}
      {showStats && (
        <div className="flex flex-wrap items-center gap-y-3">
          {stats.map(([label, value], i) => (
            <div
              key={label}
              className={cn("min-w-28 flex-1 pr-5", i > 0 && "border-l pl-5")}
            >
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <span
                  aria-hidden
                  className="size-2 rounded-[3px]"
                  style={{ background: METRICS[metric].color }}
                />
                {label}
              </p>
              <p className="mt-1 text-lg font-semibold tracking-tight tabular-nums">
                {value}
              </p>
            </div>
          ))}
          {action}
        </div>
      )}
      {children}
    </div>
  );
}
