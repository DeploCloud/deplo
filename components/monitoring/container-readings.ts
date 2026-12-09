import type { createTranslator } from "next-intl";

import type { Messages } from "@/lib/i18n/catalog";
import type { Formats } from "@/lib/i18n/format";
import type { Metric } from "./metric-panel";

// monitoring.readings, from useTranslations or getTranslations.
export type ReadingWords = ReturnType<
  typeof createTranslator<Messages, "monitoring.readings">
>;

export interface ContainerSample {
  online: boolean;
  ts: number;
  // Percent of ONE core, summed over the running containers.
  cpu: number;
  memUsed: number;
  memLimit: number;
  memPct: number;
  netRx: number;
  netTx: number;
  blockRead: number;
  blockWrite: number;
  pids: number;
  running: number;
  containers: number;
  hostCores: number;
  // Each server's share, when the history spans several servers.
  members?: { server?: string; cpu: number; memUsed: number }[];
}

/** The resource limits each container of the workload has, null where none is set. */
export interface Limits {
  cpuCores: number | null;
  memoryMb: number | null;
}

/** One sample as the dashboard reads it: shares of what the workload may use, and rates per second. */
export interface Reading {
  ts: number;
  cpu: number;
  mem: number;
  rx: number;
  tx: number;
  read: number;
  write: number;
  members: { server: string; cpu: number; mem: number }[];
}

export const pct = (f: Formats, v: number) => `${f.fixed(v, v < 10 ? 1 : 0)}%`;
const rate = (f: Formats, v: number) => `${f.size(v)}/s`;
const cores = (t: ReadingWords, n: number) =>
  t("cores", { count: Number(n.toFixed(2)) });
const copies = (s: ContainerSample) => Math.max(s.running, 1);

/** The cores the workload may use now: its limit on every running copy, else the whole server. */
export function allowedCores(s: ContainerSample, limits: Limits): number {
  if (limits.cpuCores == null) return s.hostCores;
  const capped = limits.cpuCores * copies(s);
  return s.hostCores > 0 ? Math.min(capped, s.hostCores) : capped;
}

function cpuShare(cpu: number, s: ContainerSample, limits: Limits): number {
  const allowed = allowedCores(s, limits);
  return allowed > 0 ? cpu / allowed : cpu;
}

export function readings(
  samples: readonly ContainerSample[],
  limits: Limits,
): Reading[] {
  return samples.map((s, i) => {
    const prev = samples[i - 1];
    const dt = prev ? (s.ts - prev.ts) / 1000 : 0;
    const per = (cur: number, was: number | undefined) =>
      was !== undefined && dt > 0 ? Math.max(0, (cur - was) / dt) : 0;
    return {
      ts: s.ts,
      cpu: cpuShare(s.cpu, s, limits),
      mem: s.memPct,
      rx: per(s.netRx, prev?.netRx),
      tx: per(s.netTx, prev?.netTx),
      read: per(s.blockRead, prev?.blockRead),
      write: per(s.blockWrite, prev?.blockWrite),
      members: (s.members ?? []).flatMap((m) =>
        m.server
          ? [
              {
                server: m.server,
                cpu: cpuShare(m.cpu, s, limits),
                mem: s.memLimit > 0 ? (m.memUsed / s.memLimit) * 100 : 0,
              },
            ]
          : [],
      ),
    };
  });
}

export const VALUE: Record<Metric, (r: Reading) => number> = {
  cpu: (r) => r.cpu,
  memory: (r) => r.mem,
  disk: (r) => r.read + r.write,
  network: (r) => r.rx + r.tx,
};

const FORMAT: Record<Metric, (f: Formats, v: number) => string> = {
  cpu: pct,
  memory: pct,
  disk: rate,
  network: rate,
};

export function formatReading(f: Formats, m: Metric, r: Reading): string {
  return FORMAT[m](f, VALUE[m](r));
}

export function containerHeadline(
  t: ReadingWords,
  f: Formats,
  m: Metric,
  s: ContainerSample,
  r: Reading,
  limits: Limits,
): [string, string] {
  if (m === "cpu") {
    const allowed = allowedCores(s, limits);
    if (!(allowed > 0)) return [pct(f, r.cpu), t("ofOneCore")];
    const words = {
      used: f.fixed(s.cpu / 100, 2),
      cores: cores(t, allowed),
    };
    return [
      pct(f, r.cpu),
      limits.cpuCores != null ? t("cpuLimit", words) : t("cpuServer", words),
    ];
  }
  if (m === "memory") {
    const of = f.size(s.memLimit);
    return [
      f.size(s.memUsed),
      limits.memoryMb != null
        ? t("memoryLimit", { of })
        : t("memoryServer", { of }),
    ];
  }
  if (m === "disk")
    return [rate(f, r.read), t("diskRate", { rate: rate(f, r.write) })];
  return [rate(f, r.rx), t("networkRate", { rate: rate(f, r.tx) })];
}

/** The three numbers under the chart; `limit` marks the one a "Change" link goes with. */
export function containerStats(
  t: ReadingWords,
  f: Formats,
  m: Metric,
  window: readonly Reading[],
  s: ContainerSample,
  limits: Limits,
): { label: string; value: string; limit?: boolean }[] {
  const values = window.map(VALUE[m]);
  const avg = values.reduce((a, b) => a + b, 0) / Math.max(values.length, 1);
  const peak = Math.max(0, ...values);
  const last = window[window.length - 1];
  if (m === "cpu")
    return [
      { label: t("stats.average"), value: pct(f, avg) },
      { label: t("stats.highest"), value: pct(f, peak) },
      {
        label: t("stats.limit"),
        value:
          limits.cpuCores != null
            ? cores(t, limits.cpuCores * copies(s))
            : t("stats.none"),
        limit: true,
      },
    ];
  if (m === "memory")
    return [
      { label: t("stats.used"), value: f.size(s.memUsed) },
      { label: t("stats.highest"), value: pct(f, peak) },
      {
        label: t("stats.limit"),
        value:
          limits.memoryMb != null
            ? f.size(limits.memoryMb * 1024 * 1024 * copies(s))
            : t("stats.none"),
        limit: true,
      },
    ];
  if (m === "disk")
    return [
      { label: t("stats.read"), value: rate(f, last?.read ?? 0) },
      { label: t("stats.written"), value: rate(f, last?.write ?? 0) },
      { label: t("stats.highest"), value: rate(f, peak) },
    ];
  return [
    { label: t("stats.received"), value: rate(f, last?.rx ?? 0) },
    { label: t("stats.sent"), value: rate(f, last?.tx ?? 0) },
    { label: t("stats.highest"), value: rate(f, peak) },
  ];
}
