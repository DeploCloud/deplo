"use client";

import { useKept } from "@/components/monitoring/tab-memory";
import {
  MonitoringDashboard,
  MonitoringDashboardSkeleton,
  type DashboardSnapshot,
} from "./monitoring-dashboard";

// A tab that has opened Monitoring paints it again while the fresh page loads.
export default function Loading() {
  const [last] = useKept<DashboardSnapshot | null>(
    "dashboard",
    (kept) => kept ?? null,
  );
  if (!last) return <MonitoringDashboardSkeleton />;
  return (
    <div aria-busy inert>
      <MonitoringDashboard {...last} initialHistory={[]} initialFleet={[]} />
    </div>
  );
}
