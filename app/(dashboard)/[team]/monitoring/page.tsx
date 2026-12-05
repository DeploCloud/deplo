import { listServers } from "@/lib/data/servers/roster";
import { isDeploHostServer } from "@/lib/deploy/domains";
import {
  getFleetMetrics,
  getServerMetricsHistory,
} from "@/lib/data/monitoring";
import { isInstanceAdmin, reachesWholeTeam } from "@/lib/membership";
import { EmptyState } from "@/components/shared/empty-state";
import { agentReach } from "@/lib/version";
import { MonitoringDashboard } from "./monitoring-dashboard";
import { TeamMonitoringLockedArt } from "@/components/art/access";

export const metadata = { title: "Monitoring" };

export default async function MonitoringPage() {
  if (!(await reachesWholeTeam()))
    return (
      <EmptyState
        graphic={<TeamMonitoringLockedArt />}
        title="Outside your access"
        docs="roles.floorCeiling"
        description="Your role reaches part of this team. The hosts belong to the whole of it."
      />
    );

  const [servers, fleet, canManageServers] = await Promise.all([
    listServers(),
    getFleetMetrics(),
    isInstanceAdmin(),
  ]);

  const shown = servers.filter((s) => !s.importOnly);
  const initialHistory = shown[0]
    ? await getServerMetricsHistory(shown[0].id)
    : [];

  return (
    <MonitoringDashboard
      servers={shown.map((s) => ({
        id: s.id,
        name: s.name,
        status: s.status,
        ip: s.ip,
        dockerVersion: s.dockerVersion,
        isDeploHost: isDeploHostServer(s),
        // Nothing to refuse until its agent has enrolled.
        agentReach: s.agent?.certFingerprint ? agentReach(s) : "usable",
      }))}
      initialHistory={initialHistory}
      initialFleet={fleet}
      canManageServers={canManageServers}
    />
  );
}
