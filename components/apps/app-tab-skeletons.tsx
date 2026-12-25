"use client";

import { useParams } from "next/navigation";
import dynamic from "next/dynamic";
import { AppOverviewSkeleton } from "@/components/apps/tab-skeletons/overview";

// A skeleton is drawn from the tab's own components, so each loads apart: no page carries every tab's code.
const loading = () => <div aria-busy />;
const Deployments = dynamic(
  () =>
    import("./tab-skeletons/deployments").then((m) => m.DeploymentsSkeleton),
  { loading },
);
const DeploymentDetail = dynamic(
  () =>
    import("./tab-skeletons/deployment-detail").then(
      (m) => m.DeploymentDetailSkeleton,
    ),
  { loading },
);
const Domains = dynamic(
  () => import("./tab-skeletons/domains").then((m) => m.DomainsSkeleton),
  { loading },
);
const Environment = dynamic(
  () =>
    import("./tab-skeletons/environment").then((m) => m.EnvironmentSkeleton),
  { loading },
);
const PullRequests = dynamic(
  () =>
    import("./tab-skeletons/pull-requests").then((m) => m.PullRequestsSkeleton),
  { loading },
);
const Monitoring = dynamic(
  () => import("./tab-skeletons/monitoring").then((m) => m.MonitoringSkeleton),
  { loading },
);
const Activity = dynamic(
  () => import("./tab-skeletons/activity").then((m) => m.ActivitySkeleton),
  { loading },
);
const Logs = dynamic(
  () => import("./tab-skeletons/logs").then((m) => m.LogsSkeleton),
  { loading },
);
const CronJobs = dynamic(
  () =>
    import("@/components/crons/cron-jobs-list").then(
      (m) => m.CronJobsListSkeleton,
    ),
  { loading },
);
const Backups = dynamic(
  () =>
    import("@/components/storage/backups-panel/backups-panel").then(
      (m) => m.BackupsPanelSkeleton,
    ),
  { loading },
);
const LiveConsole = dynamic(
  () =>
    import("@/components/apps/live-console").then((m) => m.LiveConsoleSkeleton),
  { loading },
);

// The content of the App tab at `tab` (the path after the App's root), as its loading state draws it.
export function AppTabSkeleton({ tab }: { tab: string }) {
  const { slug } = useParams<{ slug: string }>();
  if (tab === "" || tab === "/") return <AppOverviewSkeleton />;
  if (tab === "/deployments") return <Deployments />;
  if (/^\/deployments\/[^/]+\/?$/.test(tab)) return <DeploymentDetail />;
  if (tab === "/domains") return <Domains />;
  if (tab === "/environment") return <Environment />;
  if (tab === "/pull-requests") return <PullRequests />;
  if (tab === "/monitoring") return <Monitoring />;
  if (tab === "/activity") return <Activity />;
  if (tab === "/cron-jobs") return <CronJobs />;
  if (tab === "/backups") return <Backups kind="app" />;
  if (tab === "/logs") return <Logs />;
  if (tab === "/console") return <LiveConsole slug={slug} />;
  return null;
}
