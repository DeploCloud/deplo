import "server-only";

import { dispatchServerAlert } from "./dispatch";
import { localized, type Localized } from "./text";
import type { ServerMetrics } from "../data/monitoring";

export const LIMIT_PCT = { cpu: 90, mem: 90, disk: 90 } as const;
export const CLEAR_PCT = 85;
export const SUSTAIN_MS = 5 * 60_000;

type Metric = "cpu" | "mem" | "disk";

interface High {
  since: number;
  alerted: boolean;
}

const KEY = Symbol.for("deplo.notify.thresholds");
const highSince = ((globalThis as Record<symbol, unknown>)[KEY] ??= new Map<
  string,
  High
>()) as Map<string, High>;

const READ: Record<Metric, (m: ServerMetrics) => number> = {
  cpu: (m) => m.cpu,
  mem: (m) => m.memPct,
  disk: (m) => m.diskPct,
};

export function checkResourceThresholds(
  serverId: string,
  serverName: string,
  m: ServerMetrics,
  now: number = Date.now(),
): void {
  for (const alert of evaluateThresholds(serverId, serverName, m, now))
    dispatchServerAlert(serverId, alert);
}

export interface ThresholdAlert extends Localized {
  key: "server_disk_low" | "server_resources_high";
  dedupe: { id: string; state: "high" | "ok" };
  path: string;
}

export function evaluateThresholds(
  serverId: string,
  serverName: string,
  m: ServerMetrics,
  now: number = Date.now(),
): ThresholdAlert[] {
  const out: ThresholdAlert[] = [];
  for (const metric of ["cpu", "mem", "disk"] as const) {
    const value = READ[metric](m);
    if (!Number.isFinite(value)) continue;
    const slot = `${serverId}:${metric}`;

    const key =
      metric === "disk"
        ? ("server_disk_low" as const)
        : ("server_resources_high" as const);

    if (value >= LIMIT_PCT[metric]) {
      const high = highSince.get(slot);
      if (!high) {
        highSince.set(slot, { since: now, alerted: false });
        continue;
      }
      if (now - high.since < SUSTAIN_MS) continue;
      high.alerted = true;
      out.push({
        key,
        dedupe: { id: slot, state: "high" },
        ...localized((t) => ({
          title: t("servers.high.title", {
            server: serverName,
            metric,
            value: Math.round(value),
          }),
          body:
            metric === "disk"
              ? t("servers.high.disk", {
                  used: gb(m.diskUsed),
                  total: gb(m.diskTotal),
                })
              : t("servers.high.body", { limit: LIMIT_PCT[metric] }),
        })),
        path: "/monitoring",
      });
    } else if (value < CLEAR_PCT) {
      // Only announce a recovery that was announced, or every healthy server says "back to normal" after a restart.
      const wasAlerted = highSince.get(slot)?.alerted === true;
      highSince.delete(slot);
      if (wasAlerted)
        out.push({
          key,
          dedupe: { id: slot, state: "ok" },
          ...localized((t) => ({
            title: t("servers.normal.title", { server: serverName, metric }),
            body: t("servers.normal.body", { value: Math.round(value) }),
          })),
          path: "/monitoring",
        });
    }
  }
  return out;
}

function gb(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

export function __resetThresholds(): void {
  highSince.clear();
}
