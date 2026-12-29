import { type XY } from "@/lib/monitoring/chart-geometry";
import { type Formats, type Formatter } from "@/lib/i18n/format";
import {
  type ChartUnit,
  TIME_STEPS_S,
  type ChartPoint,
} from "./time-series-chart";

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

export function yTicksFor(unit: ChartUnit, dataMax: number): number[] {
  if (unit === "percent")
    return dataMax <= 100 ? [0, 25, 50, 75, 100] : linearTicks(dataMax, 4);
  if (unit === "bytesPerSec") return linearTicks(Math.max(dataMax, 1000), 4);
  return linearTicks(Math.max(dataMax, 1), 4);
}

export function fmtAxis(
  f: Formats,
  format: Formatter,
  v: number,
  unit: ChartUnit,
): string {
  if (unit === "percent") return `${Math.round(v)}%`;
  if (unit === "bytesPerSec") return v === 0 ? "0" : `${f.size(v)}/s`;
  return format.number(v, { maximumFractionDigits: 2 });
}

export function timeTicks(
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

export function fmtTime(ts: number, withSeconds: boolean): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, "0");
  const base = `${p(d.getHours())}:${p(d.getMinutes())}`;
  return withSeconds ? `${base}:${p(d.getSeconds())}` : base;
}

export function segmentsFor(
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
