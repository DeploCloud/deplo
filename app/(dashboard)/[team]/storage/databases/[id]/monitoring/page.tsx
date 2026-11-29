import { notFound } from "next/navigation";
import { getDatabase } from "@/lib/data/databases/rows";
import { getDatabaseMetricsHistory } from "@/lib/data/container-metrics";
import { listServers } from "@/lib/data/servers/roster";
import { isInstanceAdmin } from "@/lib/membership";
import { serverLabel } from "@/lib/utils";
import { PageHeader } from "@/components/shared/page-header";
import { SettingsShortcut } from "@/components/shared/settings-shortcut";
import { ContainerMonitoringDashboard } from "@/components/monitoring/container-monitoring-dashboard";
import { HostChip } from "@/components/monitoring/host-chip";

export const metadata = { title: "Monitoring" };

export default async function DatabaseMonitoringPage(
  props: PageProps<"/[team]/storage/databases/[id]/monitoring">,
) {
  const { id } = await props.params;
  const db = await getDatabase(id);
  if (!db) notFound();

  const [initialHistory, servers, canManageServers] = await Promise.all([
    getDatabaseMetricsHistory(db.id),
    listServers(),
    isInstanceAdmin(),
  ]);
  const host = servers.find((s) => s.id === db.serverId);

  return (
    <div className="space-y-5">
      <PageHeader
        level="section"
        docs="monitoring.overview"
        title="Monitoring"
        description="Real-time CPU, memory, disk and network for this database."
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
              href={`/storage/databases/${db.id}/settings/resources`}
              label="Resource limits"
            />
          </div>
        }
      />
      <ContainerMonitoringDashboard
        kind="database"
        id={db.id}
        initialHistory={initialHistory}
        resources={db.resources}
        limitsHref={`/storage/databases/${db.id}/settings/resources`}
      />
    </div>
  );
}
