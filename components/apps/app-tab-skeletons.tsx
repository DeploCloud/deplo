"use client";

import { useParams } from "next/navigation";
import { AppOverviewSkeleton } from "@/components/apps/tab-skeletons/overview";
import { tabSkeletons } from "@/components/shared/tab-skeletons";

export const appTabs = tabSkeletons({
  "/deployments": () =>
    import("./tab-skeletons/deployments").then((m) => m.DeploymentsSkeleton),
  "/deployments/[id]": () =>
    import("./tab-skeletons/deployment-detail").then(
      (m) => m.DeploymentDetailSkeleton,
    ),
  "/domains": () =>
    import("./tab-skeletons/domains").then((m) => m.DomainsSkeleton),
  "/environment": () =>
    import("./tab-skeletons/environment").then((m) => m.EnvironmentSkeleton),
  "/pull-requests": () =>
    import("./tab-skeletons/pull-requests").then((m) => m.PullRequestsSkeleton),
  "/monitoring": () =>
    import("./tab-skeletons/monitoring").then((m) => m.MonitoringSkeleton),
  "/activity": () =>
    import("./tab-skeletons/activity").then((m) => m.ActivitySkeleton),
  "/cron-jobs": () =>
    import("@/components/crons/cron-jobs-list").then(
      (m) => m.CronJobsListSkeleton,
    ),
  "/backups": () =>
    import("@/components/storage/backups-panel/backups-panel").then(
      (m) =>
        function AppBackupsSkeleton() {
          return <m.BackupsPanelSkeleton kind="app" />;
        },
    ),
  "/logs": () => import("./tab-skeletons/logs").then((m) => m.LogsSkeleton),
  "/console": () =>
    import("@/components/apps/live-console").then(
      (m) =>
        function AppConsoleSkeleton() {
          const { slug } = useParams<{ slug: string }>();
          return <m.LiveConsoleSkeleton slug={slug} />;
        },
    ),
});

// The content of the App tab at `tab` (the path after the App's root), as its loading state draws it.
export function AppTabSkeleton({ tab }: { tab: string }) {
  if (tab === "" || tab === "/") return <AppOverviewSkeleton />;
  const name = /^\/deployments\/[^/]+\/?$/.test(tab)
    ? "/deployments/[id]"
    : tab;
  return appTabs.has(name) ? <appTabs.Tab name={name} /> : null;
}
