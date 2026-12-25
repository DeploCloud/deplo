import type { AppUsage, TeamUsage } from "@deplocloud/sdk/manifest";
import { type Budget, call, codeOf } from "./shared/host";
import {
  type ApiUsage,
  type ApiUsageMonth,
  LIMIT_NAMES,
  type ServiceRow,
} from "./shared/types";

/** What a Managed's team or a single App used; null when nothing says it. */
async function measured(
  { mode, team_id: teamId, app_id: appId }: ServiceRow,
  month: "current" | "previous",
): Promise<AppUsage | TeamUsage["usage"]> {
  if (!teamId || (mode === "app" && !appId)) return null;
  try {
    const read = await call("usage.read", {
      teamId,
      month,
      ...(mode === "app" && { appId: appId! }),
    });
    return (mode === "app" ? read.app : read.usage) ?? null;
  } catch (e) {
    // The team or the App is gone, and its row not yet.
    if (codeOf(e) === "NOT_FOUND") return null;
    throw e;
  }
}

const mb = (bytes: number | null | undefined) =>
  bytes == null ? null : Math.round(bytes / 1024 ** 2);
const whole = (n: number | null | undefined) =>
  n == null ? null : Math.round(n);

async function monthOf(
  service: ServiceRow,
  back: 0 | 1,
): Promise<ApiUsageMonth> {
  const now = new Date();
  const month = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back),
  )
    .toISOString()
    .slice(0, 7);
  const used = await measured(service, back ? "previous" : "current");
  const [into, out] = [used?.trafficInBytes, used?.trafficOutBytes];
  return {
    month,
    disk_mb: mb(used?.diskBytes),
    traffic_mb: into == null || out == null ? null : mb(into + out),
    cpu_millis: whole(used?.cpuMillis),
    memory_mb: mb(used?.memoryBytes),
  };
}

/** In the order given; shorter when the time ends, but never empty: a page must go on. */
export async function usageOf(
  services: ServiceRow[],
  budget: Budget,
): Promise<ApiUsage[]> {
  const usage: ApiUsage[] = [];
  for (const s of services) {
    if (usage.length && !budget.has(1_500)) break;
    const [current_month, previous_month] = await Promise.all([
      monthOf(s, 0),
      monthOf(s, 1),
    ]);
    usage.push({
      order_id: s.order_id,
      sold: Object.fromEntries(
        LIMIT_NAMES.filter((l) => s[l] !== null).map((l) => [l, s[l]!]),
      ),
      current_month,
      previous_month,
    });
  }
  return usage;
}

/** Null is not measured. */
export const diskUsedMb = async (service: ServiceRow): Promise<number | null> =>
  mb((await measured(service, "current"))?.diskBytes);
