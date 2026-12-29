"use client";

import { useFlatPathname } from "@/lib/nav";
import OverviewLoading from "@/app/(dashboard)/[team]/storage/databases/[id]/(overview)/loading";
import { tabSkeletons } from "@/components/shared/tab-skeletons";

export const databaseTabs = tabSkeletons({
  activity: () =>
    import("@/app/(dashboard)/[team]/storage/databases/[id]/activity/loading").then(
      (m) => m.default,
    ),
  backups: () =>
    import("@/app/(dashboard)/[team]/storage/databases/[id]/backups/loading").then(
      (m) => m.default,
    ),
  "cron-jobs": () =>
    import("@/app/(dashboard)/[team]/storage/databases/[id]/cron-jobs/loading").then(
      (m) => m.default,
    ),
  monitoring: () =>
    import("@/app/(dashboard)/[team]/storage/databases/[id]/monitoring/loading").then(
      (m) => m.default,
    ),
  logs: () =>
    import("@/app/(dashboard)/[team]/storage/databases/[id]/logs/loading").then(
      (m) => m.default,
    ),
  console: () =>
    import("@/app/(dashboard)/[team]/storage/databases/[id]/console/loading").then(
      (m) => m.default,
    ),
});

/** The loading state of whichever database tab the address names, reused from the tab itself. */
export function DatabaseTabSkeleton() {
  const pathname = useFlatPathname();
  const tab =
    /^\/storage\/databases\/[^/]+\/?([^/]*)/.exec(pathname)?.[1] ?? "";
  if (tab === "") return <OverviewLoading />;
  return databaseTabs.has(tab) ? (
    <databaseTabs.Tab name={tab} />
  ) : (
    <div aria-busy />
  );
}
