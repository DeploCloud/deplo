import type { Budget } from "./shared/host";
import {
  type ApiUsage,
  type ApiUsageMonth,
  LIMIT_NAMES,
  type ServiceRow,
} from "./shared/types";

const notMeasured = (month: string): ApiUsageMonth => ({
  month,
  disk_mb: null,
  traffic_mb: null,
  cpu_millis: null,
  memory_mb: null,
});

/** In the order given; shorter when the time ends. */
export async function usageOf(
  services: ServiceRow[],
  _budget: Budget,
): Promise<ApiUsage[]> {
  const now = new Date();
  const month = (back: number) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back))
      .toISOString()
      .slice(0, 7);
  return services.map((s) => ({
    order_id: s.order_id,
    sold: Object.fromEntries(
      LIMIT_NAMES.filter((l) => s[l] !== null).map((l) => [l, s[l]!]),
    ),
    current_month: notMeasured(month(0)),
    previous_month: notMeasured(month(1)),
  }));
}

/** Null is not measured. */
export async function diskUsedMb(_service: ServiceRow): Promise<number | null> {
  return null;
}
