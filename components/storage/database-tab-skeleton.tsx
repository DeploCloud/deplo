"use client";

import dynamic from "next/dynamic";
import { useFlatPathname } from "@/lib/nav";
import OverviewLoading from "@/app/(dashboard)/[team]/storage/databases/[id]/loading";

// Each tab's code loads apart, only when the address names it.
const loading = () => <div aria-busy />;
const ActivityLoading = dynamic(
  () =>
    import("@/app/(dashboard)/[team]/storage/databases/[id]/activity/loading"),
  { loading },
);
const BackupsLoading = dynamic(
  () =>
    import("@/app/(dashboard)/[team]/storage/databases/[id]/backups/loading"),
  { loading },
);
const CronJobsLoading = dynamic(
  () =>
    import("@/app/(dashboard)/[team]/storage/databases/[id]/cron-jobs/loading"),
  { loading },
);
const MonitoringLoading = dynamic(
  () =>
    import("@/app/(dashboard)/[team]/storage/databases/[id]/monitoring/loading"),
  { loading },
);
const LogsLoading = dynamic(
  () => import("@/app/(dashboard)/[team]/storage/databases/[id]/logs/loading"),
  { loading },
);
const ConsoleLoading = dynamic(
  () =>
    import("@/app/(dashboard)/[team]/storage/databases/[id]/console/loading"),
  { loading },
);

const TABS: Record<string, React.ComponentType> = {
  "": OverviewLoading,
  activity: ActivityLoading,
  backups: BackupsLoading,
  "cron-jobs": CronJobsLoading,
  monitoring: MonitoringLoading,
  logs: LogsLoading,
  console: ConsoleLoading,
};

/** The loading state of whichever database tab the address names, reused from the tab itself. */
export function DatabaseTabSkeleton() {
  const pathname = useFlatPathname();
  const tab =
    /^\/storage\/databases\/[^/]+\/?([^/]*)/.exec(pathname)?.[1] ?? "";
  const Tab = TABS[tab];
  return Tab ? <Tab /> : <div aria-busy />;
}
