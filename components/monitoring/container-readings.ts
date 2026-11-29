import { friendlyBytes } from "@/lib/utils";
import type { Metric } from "./metric-panel";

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

export const pct = (v: number) =>
  v < 10 ? `${v.toFixed(1)}%` : `${Math.round(v)}%`;
const rate = (v: number) => `${friendlyBytes(v)}/s`;
const cores = (n: number) =>
  `${Number(n.toFixed(2))} core${n === 1 ? "" : "s"}`;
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

const FORMAT: Record<Metric, (v: number) => string> = {
  cpu: pct,
  memory: pct,
  disk: rate,
  network: rate,
};

export function formatReading(m: Metric, r: Reading): string {
  return FORMAT[m](VALUE[m](r));
}

export function containerHeadline(
  m: Metric,
  s: ContainerSample,
  r: Reading,
  limits: Limits,
): [string, string] {
  if (m === "cpu") {
    const allowed = allowedCores(s, limits);
    if (!(allowed > 0)) return [pct(r.cpu), "of one core"];
    const of = limits.cpuCores != null ? "its limit" : "the server";
    return [
      pct(r.cpu),
      `of ${of}, ${(s.cpu / 100).toFixed(2)} of ${cores(allowed)}`,
    ];
  }
  if (m === "memory") {
    const of = friendlyBytes(s.memLimit);
    return [
      friendlyBytes(s.memUsed),
      limits.memoryMb != null ? `used of its ${of} limit` : `used of ${of}`,
    ];
  }
  if (m === "disk") return [rate(r.read), `read · ${rate(r.write)} written`];
  return [rate(r.rx), `in · ${rate(r.tx)} out`];
}

/** The three numbers under the chart; `limit` marks the one a "Change" link goes with. */
export function containerStats(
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
      { label: "Average", value: pct(avg) },
      { label: "Highest", value: pct(peak) },
      {
        label: "Limit",
        value:
          limits.cpuCores != null ? cores(limits.cpuCores * copies(s)) : "None",
        limit: true,
      },
    ];
  if (m === "memory")
    return [
      { label: "Used", value: friendlyBytes(s.memUsed) },
      { label: "Highest", value: pct(peak) },
      {
        label: "Limit",
        value:
          limits.memoryMb != null
            ? friendlyBytes(limits.memoryMb * 1024 * 1024 * copies(s))
            : "None",
        limit: true,
      },
    ];
  if (m === "disk")
    return [
      { label: "Read", value: rate(last?.read ?? 0) },
      { label: "Written", value: rate(last?.write ?? 0) },
      { label: "Highest", value: rate(peak) },
    ];
  return [
    { label: "Received", value: rate(last?.rx ?? 0) },
    { label: "Sent", value: rate(last?.tx ?? 0) },
    { label: "Highest", value: rate(peak) },
  ];
}
