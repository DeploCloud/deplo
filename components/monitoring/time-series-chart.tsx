"use client";

import * as React from "react";
import { useFormatter, useTranslations } from "next-intl";
import { GAP_MS, isInGap, visibleGapSpans } from "@/lib/monitoring/chart-gaps";
import {
  areaPath,
  clamp,
  linePath,
  type XY,
} from "@/lib/monitoring/chart-geometry";
import { useFormats, type Formats, type Formatter } from "@/lib/i18n/format";
import { motion } from "motion/react";
import { FADE } from "@/components/motion/presets";
import { CollectingChart } from "./collecting-chart";

export interface ChartSeriesDef {
  key: string;
  label: string;
  color: string;
  fill?: boolean;
}

export interface ChartPoint {
  ts: number;
  values: Record<string, number>;
}

export type ChartUnit = "percent" | "bytesPerSec" | "count";

// A moment worth explaining (a move): a dashed line, with its sentence on hover.
export interface ChartMarker {
  ts: number;
  label: string;
}

const M_TOP = 10;
const M_RIGHT = 12;
const M_BOTTOM = 24;

function niceStep(rough: number): number {
  const pow = 10 ** Math.floor(Math.log10(rough));
  const frac = rough / pow;
  if (frac <= 1) return pow;
  if (frac <= 2) return 2 * pow;
  if (frac <= 5) return 5 * pow;
  return 10 * pow;
}

function linearTicks(max: number, target: number): number[] {
  const step = niceStep(max / target);
  const n = Math.max(1, Math.ceil(max / step - 1e-9));
  return Array.from({ length: n + 1 }, (_, i) =>
    Number((i * step).toFixed(10)),
  );
}

function yTicksFor(unit: ChartUnit, dataMax: number): number[] {
  if (unit === "percent")
    return dataMax <= 100 ? [0, 25, 50, 75, 100] : linearTicks(dataMax, 4);
  if (unit === "bytesPerSec") return linearTicks(Math.max(dataMax, 1000), 4);
  return linearTicks(Math.max(dataMax, 1), 4);
}

function fmtAxis(
  f: Formats,
  format: Formatter,
  v: number,
  unit: ChartUnit,
): string {
  if (unit === "percent") return `${Math.round(v)}%`;
  if (unit === "bytesPerSec") return v === 0 ? "0" : `${f.size(v)}/s`;
  return format.number(v, { maximumFractionDigits: 2 });
}

function fmtValue(f: Formats, v: number, unit: ChartUnit): string {
  if (unit === "percent") return `${f.fixed(v, 1)}%`;
  if (unit === "bytesPerSec") return `${f.size(v)}/s`;
  return f.fixed(v, 2);
}

const DAY_S = 86_400;
const TIME_STEPS_S = [
  ...[1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600],
  ...[3 * 3600, 6 * 3600, 12 * 3600, DAY_S, 2 * DAY_S, 7 * DAY_S, 30 * DAY_S],
];

function timeTicks(
  t0: number,
  t1: number,
  maxCount: number,
): { ticks: number[]; stepMs: number } {
  const span = t1 - t0;
  const stepMs =
    (TIME_STEPS_S.find((s) => span / (s * 1000) <= maxCount) ??
      Math.ceil(span / 1000 / maxCount)) * 1000;
  const ticks: number[] = [];
  for (let t = Math.ceil(t0 / stepMs) * stepMs; t <= t1; t += stepMs)
    ticks.push(t);
  return { ticks, stepMs };
}

function fmtTime(ts: number, withSeconds: boolean): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, "0");
  const base = `${p(d.getHours())}:${p(d.getMinutes())}`;
  return withSeconds ? `${base}:${p(d.getSeconds())}` : base;
}

function segmentsFor(
  pts: ChartPoint[],
  key: string,
  gapMs: number,
  xOf: (ts: number) => number,
  yOf: (v: number) => number,
): XY[][] {
  const segs: XY[][] = [];
  let cur: XY[] = [];
  let prevTs: number | null = null;
  for (const p of pts) {
    const v = p.values[key];
    if (v == null || !Number.isFinite(v)) {
      if (cur.length) segs.push(cur);
      cur = [];
      prevTs = null;
      continue;
    }
    if (prevTs !== null && p.ts - prevTs > gapMs && cur.length) {
      segs.push(cur);
      cur = [];
    }
    cur.push({ x: xOf(p.ts), y: yOf(v) });
    prevTs = p.ts;
  }
  if (cur.length) segs.push(cur);
  return segs;
}

export function TimeSeriesChart({
  series,
  points,
  windowMs,
  unit,
  height = 200,
  ariaLabel,
  markers = [],
  legend = true,
  gapMs = GAP_MS,
}: {
  series: ChartSeriesDef[];
  points: ChartPoint[];
  windowMs: number;
  unit: ChartUnit;
  height?: number;
  ariaLabel: string;
  markers?: ChartMarker[];
  // Off where the numbers beside the chart already say which line is which.
  legend?: boolean;
  // Two readings further apart than this are not joined.
  gapMs?: number;
}) {
  const t = useTranslations("monitoring");
  const f = useFormats();
  const format = useFormatter();
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(0);
  const [hoverTs, setHoverTs] = React.useState<number | null>(null);
  const [hidden, setHidden] = React.useState<Set<string>>(() => new Set());
  const uid = React.useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const clipId = `tschart-clip-${uid}`;
  const hatchId = `tschart-gap-${uid}`;
  const gradId = (key: string) => `tschart-fill-${uid}-${key}`;

  React.useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      setWidth(entries[0].contentRect.width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const visibleSeries = series.filter((s) => !hidden.has(s.key));
  const last = points.length ? points[points.length - 1] : null;
  const hasData = points.length >= 2;

  const t1 = last?.ts ?? 0;
  const t0 = t1 - windowMs;

  const firstIdx = points.findIndex((p) => p.ts >= t0);
  const drawPoints =
    firstIdx >= 0 ? points.slice(Math.max(0, firstIdx - 1)) : [];
  const hoverPoints = firstIdx >= 0 ? points.slice(firstIdx) : [];

  const gaps = visibleGapSpans(
    drawPoints.map((p) => p.ts),
    gapMs,
    t0,
    t1,
  );
  const hoverInGap = hoverTs != null && isInGap(hoverTs, gaps);

  let dataMax = 0;
  for (const p of drawPoints) {
    for (const s of visibleSeries) {
      const v = p.values[s.key];
      if (v != null && Number.isFinite(v) && v > dataMax) dataMax = v;
    }
  }

  const yTicks = yTicksFor(unit, dataMax);
  const yMax = yTicks[yTicks.length - 1];
  const yLabels = yTicks.map((t) => fmtAxis(f, format, t, unit));
  // Wide enough for "97.7 KB/s", so a percent chart and a traffic chart share one grid.
  const mLeft = Math.max(
    70,
    Math.round(Math.max(...yLabels.map((l) => l.length)) * 6.2 + 14),
  );

  const plotW = Math.max(0, width - mLeft - M_RIGHT);
  const plotH = Math.max(0, height - M_TOP - M_BOTTOM);

  const xOf = (ts: number) => mLeft + ((ts - t0) / windowMs) * plotW;
  const yOf = (v: number) => M_TOP + plotH * (1 - clamp(v / yMax, 0, 1));

  const fmtHover = (ts: number) =>
    windowMs < DAY_S * 1000
      ? fmtTime(ts, true)
      : format.dateTime(ts, { dateStyle: "medium", timeStyle: "short" });
  const xt = timeTicks(t0, t1, Math.max(3, Math.floor(plotW / 90)));

  let hoverPoint: ChartPoint | null = null;
  if (hoverTs != null && hoverPoints.length) {
    hoverPoint = hoverPoints[0];
    for (const p of hoverPoints) {
      if (Math.abs(p.ts - hoverTs) < Math.abs(hoverPoint.ts - hoverTs))
        hoverPoint = p;
    }
  }

  function onPointerMove(e: React.PointerEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const frac = clamp((e.clientX - rect.left - mLeft) / (plotW || 1), 0, 1);
    setHoverTs(t0 + frac * windowMs);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (!hoverPoints.length) return;
    const idx = hoverPoint
      ? hoverPoints.indexOf(hoverPoint)
      : hoverPoints.length - 1;
    let next: number | null = null;
    if (e.key === "ArrowLeft") next = Math.max(0, idx - 1);
    else if (e.key === "ArrowRight")
      next = Math.min(hoverPoints.length - 1, idx + 1);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = hoverPoints.length - 1;
    else if (e.key === "Escape") {
      setHoverTs(null);
      return;
    } else return;
    e.preventDefault();
    setHoverTs(hoverPoints[next].ts);
  }

  function toggleSeries(key: string) {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else {
        next.add(key);
        if (next.size >= series.length) return prev;
      }
      return next;
    });
  }

  const tooltipFlips = hoverPoint
    ? xOf(hoverPoint.ts) > mLeft + plotW * 0.55
    : false;

  return (
    <div
      ref={wrapRef}
      className="relative outline-none"
      tabIndex={0}
      role="group"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
      onBlur={() => setHoverTs(null)}
    >
      {width > 0 && hasData ? (
        <svg
          width={width}
          height={height}
          className="block"
          role="img"
          aria-label={ariaLabel}
          onPointerMove={onPointerMove}
          onPointerLeave={() => setHoverTs(null)}
        >
          <defs>
            <clipPath id={clipId}>
              <rect x={mLeft} y={M_TOP} width={plotW} height={plotH} />
            </clipPath>
            {series
              .filter((s) => s.fill)
              .map((s) => (
                <linearGradient
                  key={s.key}
                  id={gradId(s.key)}
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="1"
                >
                  <stop offset="0%" stopColor={s.color} stopOpacity={0.38} />
                  <stop offset="55%" stopColor={s.color} stopOpacity={0.1} />
                  <stop offset="100%" stopColor={s.color} stopOpacity={0} />
                </linearGradient>
              ))}

            <pattern
              id={hatchId}
              patternUnits="userSpaceOnUse"
              width={7}
              height={7}
              patternTransform="rotate(45)"
            >
              <rect
                width={7}
                height={7}
                className="fill-muted-foreground/[0.06]"
              />
              <line
                x1={0}
                y1={0}
                x2={0}
                y2={7}
                className="stroke-muted-foreground/30"
                strokeWidth={1}
              />
            </pattern>
          </defs>

          {yTicks.map((t, i) => {
            const y = yOf(t);
            return (
              <g key={t}>
                <line
                  x1={mLeft}
                  x2={mLeft + plotW}
                  y1={y}
                  y2={y}
                  className="stroke-border"
                  strokeWidth={1}
                  shapeRendering="crispEdges"
                />
                <text
                  x={mLeft - 8}
                  y={y}
                  dy="0.32em"
                  textAnchor="end"
                  className="fill-muted-foreground text-[10px] tabular-nums"
                >
                  {yLabels[i]}
                </text>
              </g>
            );
          })}

          {xt.ticks.map((t) => {
            const x = xOf(t);
            return (
              <g key={t}>
                <line
                  x1={x}
                  x2={x}
                  y1={M_TOP}
                  y2={M_TOP + plotH}
                  className="stroke-border/60"
                  strokeWidth={1}
                  shapeRendering="crispEdges"
                />
                <text
                  x={clamp(x, mLeft + 14, width - 26)}
                  y={height - 6}
                  textAnchor="middle"
                  className="fill-muted-foreground text-[10px] tabular-nums"
                >
                  {xt.stepMs < DAY_S * 1000
                    ? fmtTime(t, xt.stepMs < 60_000)
                    : format.dateTime(t, { day: "numeric", month: "short" })}
                </text>
              </g>
            );
          })}

          {gaps.length > 0 && (
            <g clipPath={`url(#${clipId})`}>
              {gaps.map(([a, b], i) => {
                const gx = xOf(a);
                const gw = Math.max(0, xOf(b) - gx);
                return (
                  <g key={`gap-${i}`}>
                    <rect
                      x={gx}
                      y={M_TOP}
                      width={gw}
                      height={plotH}
                      fill={`url(#${hatchId})`}
                    />
                    {gw > 44 && (
                      <text
                        x={gx + gw / 2}
                        y={M_TOP + plotH / 2}
                        dy="0.32em"
                        textAnchor="middle"
                        className="fill-muted-foreground text-[10px]"
                      >
                        {t("noData")}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          )}

          <g clipPath={`url(#${clipId})`}>
            {visibleSeries.map((s) => {
              const segs = segmentsFor(drawPoints, s.key, gapMs, xOf, yOf);
              return (
                <g key={s.key}>
                  {s.fill &&
                    segs
                      .filter((seg) => seg.length > 1)
                      .map((seg, i) => (
                        <path
                          key={`a${i}`}
                          d={areaPath(seg, M_TOP + plotH)}
                          fill={`url(#${gradId(s.key)})`}
                        />
                      ))}
                  {segs.map((seg, i) =>
                    seg.length > 1 ? (
                      <path
                        key={`l${i}`}
                        d={linePath(seg)}
                        fill="none"
                        stroke={s.color}
                        strokeWidth={2}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    ) : (
                      <circle
                        key={`p${i}`}
                        cx={seg[0].x}
                        cy={seg[0].y}
                        r={2.5}
                        fill={s.color}
                      />
                    ),
                  )}
                </g>
              );
            })}
          </g>

          <g clipPath={`url(#${clipId})`}>
            {markers
              .filter((m) => m.ts >= t0 && m.ts <= t1)
              .map((m) => (
                <line
                  key={`${m.ts}:${m.label}`}
                  x1={xOf(m.ts)}
                  x2={xOf(m.ts)}
                  y1={M_TOP}
                  y2={M_TOP + plotH}
                  className="stroke-[var(--warning)]"
                  strokeWidth={1.5}
                  strokeDasharray="4 3"
                >
                  <title>{`${fmtTime(m.ts, true)} ${m.label}`}</title>
                </line>
              ))}
          </g>

          {last &&
            visibleSeries.map((s) => {
              const v = last.values[s.key];
              if (v == null || !Number.isFinite(v)) return null;
              return (
                <circle
                  key={s.key}
                  cx={xOf(last.ts)}
                  cy={yOf(v)}
                  r={4}
                  fill={s.color}
                  stroke="var(--card)"
                  strokeWidth={2}
                />
              );
            })}

          {hoverInGap && hoverTs != null && (
            <line
              x1={xOf(hoverTs)}
              x2={xOf(hoverTs)}
              y1={M_TOP}
              y2={M_TOP + plotH}
              className="stroke-foreground/30"
              strokeWidth={1}
              strokeDasharray="3 3"
            />
          )}

          {hoverPoint && !hoverInGap && (
            <g>
              <line
                x1={xOf(hoverPoint.ts)}
                x2={xOf(hoverPoint.ts)}
                y1={M_TOP}
                y2={M_TOP + plotH}
                className="stroke-foreground/30"
                strokeWidth={1}
              />
              {visibleSeries.map((s) => {
                const v = hoverPoint.values[s.key];
                if (v == null || !Number.isFinite(v)) return null;
                return (
                  <circle
                    key={s.key}
                    cx={xOf(hoverPoint.ts)}
                    cy={yOf(v)}
                    r={4}
                    fill={s.color}
                    stroke="var(--card)"
                    strokeWidth={2}
                  />
                );
              })}
            </g>
          )}
        </svg>
      ) : (
        <CollectingChart
          width={width}
          height={height}
          plot={{ x: 0, y: M_TOP, w: width, h: plotH }}
          color={series[0]?.color ?? "var(--muted-foreground)"}
          label={t("chart.collecting")}
        />
      )}

      {hoverInGap && hoverTs != null && width > 0 && (
        <div
          className="pointer-events-none absolute z-10 rounded-lg border bg-popover px-2.5 py-1.5 text-xs shadow-md"
          style={{
            left: xOf(hoverTs),
            top: M_TOP,
            transform:
              xOf(hoverTs) > mLeft + plotW * 0.55
                ? "translateX(calc(-100% - 10px))"
                : "translateX(10px)",
          }}
        >
          <p className="mb-0.5 text-muted-foreground tabular-nums">
            {fmtHover(hoverTs)}
          </p>
          <p className="font-medium text-popover-foreground">{t("noData")}</p>
          <p className="mt-1 whitespace-nowrap text-muted-foreground">
            {t("chart.noSample")}
          </p>
        </div>
      )}

      {hoverPoint && !hoverInGap && width > 0 && (
        <div
          className="pointer-events-none absolute z-10 min-w-36 rounded-lg border bg-popover px-2.5 py-1.5 text-xs shadow-md"
          style={{
            left: xOf(hoverPoint.ts),
            top: M_TOP,
            transform: tooltipFlips
              ? "translateX(calc(-100% - 10px))"
              : "translateX(10px)",
          }}
        >
          <p className="mb-1 text-muted-foreground tabular-nums">
            {fmtHover(hoverPoint.ts)}
          </p>
          <div className="space-y-0.5">
            {visibleSeries.map((s) => {
              const v = hoverPoint.values[s.key];
              return (
                <div
                  key={s.key}
                  className="flex items-center justify-between gap-4"
                >
                  <span className="flex items-center gap-1.5 whitespace-nowrap text-muted-foreground">
                    <span
                      className="h-0.5 w-3 shrink-0 rounded-full"
                      style={{ background: s.color }}
                    />
                    {s.label}
                  </span>
                  <span className="font-medium whitespace-nowrap text-popover-foreground tabular-nums">
                    {v != null && Number.isFinite(v)
                      ? fmtValue(f, v, unit)
                      : "-"}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {legend && series.length > 1 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-2">
          {series.map((s) => {
            const isHidden = hidden.has(s.key);
            const v = last?.values[s.key];
            return (
              <motion.button
                key={s.key}
                type="button"
                onClick={() => toggleSeries(s.key)}
                initial={false}
                animate={{ opacity: isHidden ? 0.4 : 1 }}
                transition={FADE.transition}
                aria-pressed={!isHidden}
                title={
                  isHidden
                    ? t("chart.show", { label: s.label })
                    : t("chart.hide", { label: s.label })
                }
                className="flex items-center gap-1.5 text-xs"
              >
                <span
                  className="h-0.5 w-3 rounded-full"
                  style={{ background: s.color }}
                />
                <span className="text-muted-foreground">{s.label}</span>
                {v != null && Number.isFinite(v) && (
                  <span className="font-medium tabular-nums">
                    {fmtValue(f, v, unit)}
                  </span>
                )}
              </motion.button>
            );
          })}
        </div>
      )}
    </div>
  );
}
