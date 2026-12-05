import { notFound } from "next/navigation";
import { getAppBySlug } from "@/lib/data/apps/listing";
import { getAppMetricsHistory } from "@/lib/data/container-metrics";
import { hasAppCapability } from "@/lib/data/node-access";
import { listServers } from "@/lib/data/servers/roster";
import { isInstanceAdmin } from "@/lib/membership";
import { serverLabel } from "@/lib/utils";
import { EmptyState } from "@/components/shared/empty-state";
import { AppMonitoringHeader } from "@/components/apps/app-tab-headers";
import { SettingsShortcut } from "@/components/shared/settings-shortcut";
import { ContainerMonitoringDashboard } from "@/components/monitoring/container-monitoring-dashboard";
import { HostChip } from "@/components/monitoring/host-chip";
import { CleanupNowButton } from "@/components/monitoring/cleanup-now-button";
import { AppMonitoringLockedArt } from "@/components/art/access";

export const metadata = { title: "Monitoring" };

export default async function AppMonitoringPage(
  props: PageProps<"/[team]/apps/[slug]/monitoring">,
) {
  const { slug } = await props.params;
  const project = await getAppBySlug(slug);
  if (!project) notFound();

  if (!(await hasAppCapability(project.id, "view_metrics"))) {
    return (
      <EmptyState
        graphic={<AppMonitoringLockedArt />}
        title="No access to monitoring"
        docs="roles.floorCeiling"
        description="You don't have permission to see this app's resource usage. Ask a team admin for the “View metrics” permission."
      />
    );
  }

  const [initialHistory, servers, canManageServers] = await Promise.all([
    getAppMetricsHistory(project.id),
    listServers(),
    isInstanceAdmin(),
  ]);
  const host = servers.find((s) => s.id === project.serverId);

  return (
    <div className="space-y-5">
      <AppMonitoringHeader
        actions={
          <div className="flex items-center gap-2">
            {host && (
              <HostChip
                serverId={host.id}
                serverName={serverLabel(host)}
                canManage={canManageServers}
              />
            )}
            <SettingsShortcut
              href={`/apps/${slug}/settings/resources`}
              label="Resource limits"
            />
          </div>
        }
      />
      <ContainerMonitoringDashboard
        kind="app"
        id={project.id}
        initialHistory={initialHistory}
        resources={project.resources}
        limitsHref={`/apps/${slug}/settings/resources`}
        diskAction={
          canManageServers &&
          host && (
            <CleanupNowButton
              serverId={host.id}
              serverName={serverLabel(host)}
            />
          )
        }
      />
    </div>
  );
}
