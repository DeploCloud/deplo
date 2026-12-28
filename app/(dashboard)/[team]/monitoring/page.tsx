import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { listServers } from "@/lib/data/servers/roster";
import { isDeploHostServer } from "@/lib/deploy/domains";
import {
  getFleetMetrics,
  getServerMetricsHistory,
} from "@/lib/data/monitoring";
import { isHostingProfile } from "@/lib/data/hosting/profile";
import { isInstanceAdmin, reachesWholeTeam } from "@/lib/membership";
import { EmptyState } from "@/components/shared/empty-state";
import { agentReach } from "@/lib/version";
import { MonitoringDashboard } from "./monitoring-dashboard";
import { TeamMonitoringLockedArt } from "@/components/art/access";

export async function generateMetadata() {
  const t = await getTranslations("monitoring.page");
  return { title: t("title") };
}

export default async function MonitoringPage() {
  if ((await isHostingProfile()) && !(await isInstanceAdmin())) notFound();
  if (!(await reachesWholeTeam())) {
    const t = await getTranslations("monitoring.page");
    const ts = await getTranslations("shared.outsideAccess");
    return (
      <EmptyState
        graphic={<TeamMonitoringLockedArt />}
        title={ts("title")}
        docs="roles.floorCeiling"
        description={t("outsideDescription")}
      />
    );
  }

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
