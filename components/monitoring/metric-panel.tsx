"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import {
  ArrowDown,
  ArrowDownUp,
  ArrowUp,
  Cpu,
  HardDrive,
  MemoryStick,
  type LucideIcon,
} from "lucide-react";
import { Sparkline } from "@/components/monitoring/sparkline";
import { Chip } from "@/components/ui/chip";
import { ScrollFade } from "@/components/ui/scroll-fade";
import { SlidingButtonGroup } from "@/components/ui/sliding-button-group";
import { Bone } from "@/components/ui/skeleton";
import type { ServerMetrics } from "@/lib/data/monitoring";
import { ReaderTime } from "@/components/shared/reader-time";
import { cn } from "@/lib/utils";
import type { ReadingWords } from "./container-readings";
import { fmtClock } from "./dashboard-parts";
import { spread, transferred } from "@/lib/monitoring/window-stats";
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
export const rate = (f: Formats, v: number) => `${f.size(v)}/s`;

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
  plain,
  className,
}: {
  metric: Metric;
  /** The glyph alone in the metric colour, for a spot too small for the tile. */
  plain?: boolean;
  className?: string;
}) {
  const { icon: Icon, color } = METRICS[metric];
  if (plain)
    return (
      <Icon
        aria-hidden
        className={cn("size-3.5 shrink-0", className)}
        style={{ color }}
        strokeWidth={2.25}
      />
    );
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
    <>
      {/* A phone gets the names only: four cards of numbers took a whole screen. */}
      <ScrollFade
        role="group"
        aria-label={t("tabs")}
        className="-mx-1 flex gap-1 p-1 sm:hidden"
      >
        {ORDER.map((m) => (
          <Chip
            key={m}
            active={m === active}
            onClick={() => onSelect(m)}
            label={t(m)}
            icon={<MetricIcon metric={m} plain />}
            className="grow justify-center gap-1 px-2.5"
          />
        ))}
      </ScrollFade>
      <SlidingButtonGroup
        aria-label={t("tabs")}
        className="grid grid-cols-2 gap-1 rounded-xl p-1 max-sm:hidden lg:grid-cols-4"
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
                />
              )}
            </span>
          </button>
        ))}
      </SlidingButtonGroup>
    </>
  );
}

/** The disk tab's sentence: how much of the disk is used. */
export function serverDiskHeadline(
  t: ReadingWords,
  f: Formats,
  cur: ServerMetrics,
): [string, string] {
  return [
    f.size(cur.diskUsed),
    t("memoryServer", { of: f.size(cur.diskTotal) }),
  ];
}

export function serverStats(
  t: ReadingWords,
  f: Formats,
  m: Metric,
  window: ServerMetrics[],
): Stat[] {
  const cur = window[window.length - 1];
  if (m === "cpu") {
    const cpu = spread(window, (s) => s.cpu);
    return [
      {
        label: t("stats.average"),
        value: pct(cpu.avg),
        sub: t("coresUsed", {
          used: f.fixed((cpu.avg / 100) * cur.cpuCores, 1),
          count: cur.cpuCores,
        }),
      },
      {
        label: t("stats.peak"),
        value: pct(cpu.peak),
        sub: t("stats.at", { time: fmtClock(cpu.peakTs) }),
      },
      {
        label: t("stats.capacity"),
        value: t("cores", { count: cur.cpuCores }),
      },
    ];
  }
  if (m === "memory") {
    const mem = spread(window, (s) => s.memUsed);
    return [
      {
        label: t("stats.average"),
        value: f.size(mem.avg),
        sub: pct((mem.avg / cur.memTotal) * 100),
      },
      {
        label: t("stats.peak"),
        value: f.size(mem.peak),
        sub: t("stats.at", { time: fmtClock(mem.peakTs) }),
      },
      {
        label: t("stats.capacity"),
        value: f.size(cur.memTotal),
        sub: t("stats.freeSize", { size: f.size(cur.memTotal - cur.memUsed) }),
      },
    ];
  }
  if (m === "disk")
    return [
      { label: t("stats.used"), value: f.size(cur.diskUsed) },
      { label: t("stats.free"), value: f.size(cur.diskTotal - cur.diskUsed) },
      { label: t("stats.total"), value: f.size(cur.diskTotal) },
    ];
  return trafficStats(t, f, window, (s) => [s.netRx, s.netTx]);
}

/** Average, peak and total of a window of received and sent rates. */
export function trafficStats<T extends { ts: number }>(
  t: ReadingWords,
  f: Formats,
  window: readonly T[],
  rates: (x: T) => [number, number],
): Stat[] {
  const rx = (x: T) => rates(x)[0];
  const tx = (x: T) => rates(x)[1];
  const down = spread(window, rx);
  const up = spread(window, tx);
  return [
    {
      label: t("stats.average"),
      value: { received: rate(f, down.avg), sent: rate(f, up.avg) },
    },
    {
      label: t("stats.peak"),
      value: { received: rate(f, down.peak), sent: rate(f, up.peak) },
    },
    {
      label: t("stats.total"),
      value: {
        received: f.size(transferred(window, rx)),
        sent: f.size(transferred(window, tx)),
      },
    },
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

/** A number beside the chart; a pair is what came in and what went out. */
export interface Stat {
  label: string;
  value: React.ReactNode | { received: string; sent: string };
  sub?: React.ReactNode;
}

const isPair = (v: Stat["value"]): v is { received: string; sent: string } =>
  typeof v === "object" && v !== null && "received" in v;

function StatValue({ value }: { value: Stat["value"] }) {
  const t = useTranslations("monitoring.readings.stats");
  if (!isPair(value)) return value;
  const [inColor, outColor] = METRIC_SERIES.network.map((s) => s.color);
  return (
    <span className="flex flex-col gap-1 text-sm">
      {(
        [
          [t("received"), value.received, inColor, ArrowDown],
          [t("sent"), value.sent, outColor, ArrowUp],
        ] as const
      ).map(([label, v, color, Arrow]) => (
        <span key={label} className="flex items-center gap-1.5">
          <Arrow aria-hidden className="size-3.5 shrink-0" style={{ color }} />
          <span className="sr-only">{label}</span>
          {v}
        </span>
      ))}
    </span>
  );
}

// Three numbers on the left of the chart; disk keeps its sentence and its row under the chart for now.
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
  stats: Stat[];
  chart: React.ReactNode;
  action?: React.ReactNode;
  showStats?: boolean;
  children?: React.ReactNode;
}) {
  if (metric !== "disk")
    return (
      <div className="space-y-4">
        <div className="flex flex-col gap-6 lg:flex-row">
          <dl className="grid grid-cols-3 content-center gap-x-6 gap-y-5 lg:w-44 lg:shrink-0 lg:grid-cols-1 lg:border-e lg:pe-6">
            {stats.map((s) => (
              <div key={s.label} className="min-h-16">
                <dt className="text-xs text-muted-foreground">{s.label}</dt>
                <dd className="mt-1 text-xl leading-none font-semibold tracking-tight tabular-nums">
                  <StatValue value={s.value} />
                </dd>
                {s.sub && (
                  <dd className="mt-1.5 text-xs text-muted-foreground tabular-nums">
                    <ReaderTime>{s.sub}</ReaderTime>
                  </dd>
                )}
              </div>
            ))}
          </dl>
          <div className="min-w-0 flex-1">{chart}</div>
        </div>
        {children}
      </div>
    );
  return (
    <div className="space-y-4">
      {headline && <MetricHeadline headline={headline} />}
      {chart}
      {showStats && (
        <div className="flex flex-wrap items-center gap-y-3">
          {stats.map(({ label, value }, i) => (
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
                <StatValue value={value} />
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
