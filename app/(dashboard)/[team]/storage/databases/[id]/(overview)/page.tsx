import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getDatabase } from "@/lib/data/databases/rows";
import {
  databasePublicHost,
  getDatabaseVolumeBytes,
} from "@/lib/data/databases/stack";
import { getDatabaseBackupSummary } from "@/lib/data/backups/run-listing";
import { getDatabaseMetrics } from "@/lib/data/monitoring/containers";
import { getServerById } from "@/lib/data/servers/roster";
import { canExposePorts, currentCapabilities } from "@/lib/membership";
import { dedicatedIpHint } from "@/lib/data/quotas/quota";
import { listAllEnvironmentsForTeam } from "@/lib/data/environments";
import { listDatabaseAppLinks } from "@/lib/data/databases/link-options";
import { DatabaseOverview } from "@/components/storage/database-overview";
import { DataStat } from "@/components/storage/database-stats";
import { DatabaseRelabelNotice } from "@/components/storage/database-health-stat";
import { DataCopyNotice } from "@/components/shared/data-copy-notice";
import { ExtensionSlots } from "@/components/extensions/extension-slots";
import { SlotPanel } from "@/components/extensions/slot-panel";
import type { ContainerMetrics } from "@/lib/data/monitoring/containers";
import type { DatabaseDTO } from "@/lib/data/databases/rows";
import { SecurityUpdatesNotice } from "@/components/security-updates/security-updates-notice";
import { getLocale } from "next-intl/server";
import { localizeErrorText } from "@/lib/i18n/error-match";

export default async function DatabaseOverviewPage(
  props: PageProps<"/[team]/storage/databases/[id]">,
) {
  const { id } = await props.params;
  const db = await getDatabase(id);
  if (!db) notFound();

  const [server, caps, mayExposePorts, backups, metrics, appLinks] =
    await Promise.all([
      getServerById(db.serverId),
      currentCapabilities(),
      canExposePorts({ serverId: db.serverId, id: db.id }),
      getDatabaseBackupSummary(db.id),
      getDatabaseMetrics(db.id),
      listDatabaseAppLinks(db.id),
    ]);
  const can = new Set(caps);
  const allEnvs = await listAllEnvironmentsForTeam();
  const env = db.environmentId
    ? (allEnvs.find((e) => e.id === db.environmentId) ?? null)
    : null;
  const environmentLabel = env ? `${env.projectName} / ${env.name}` : null;
  const environments = allEnvs.map((e) => ({
    id: e.id,
    name: e.name,
    projectId: e.projectId,
    projectName: e.projectName,
    projectColor: e.projectColor,
  }));
  const monitoringHref = `/storage/databases/${db.id}/monitoring`;

  return (
    <div className="space-y-6">
      <DataCopyNotice
        kind="database"
        id={db.id}
        name={db.name}
        error={
          db.migrationRunId
            ? ""
            : localizeErrorText(await getLocale(), db.dataCopyError)
        }
        canAccept={can.has("control_databases")}
        canRecopy={can.has("create_projects") && can.has("restore_backups")}
      />
      <DatabaseRelabelNotice id={db.id} status={db.status} />
      <Suspense fallback={null}>
        <SecurityUpdatesNotice kind="database" id={db.id} name={db.name} />
      </Suspense>
      <DatabaseOverview
        environmentLabel={environmentLabel}
        environments={environments}
        db={db}
        serverName={server?.name ?? db.serverId}
        serverHost={await databasePublicHost(
          db,
          server?.host ?? server?.ip ?? "",
        )}
        canReveal={can.has("reveal_secrets")}
        canConfigure={can.has("configure_databases")}
        canExposePorts={mayExposePorts}
        needsDedicatedIp={await dedicatedIpHint(db.teamId, mayExposePorts, {
          serverId: db.serverId,
          id: db.id,
        })}
        canViewBackups={can.has("manage_backups")}
        backups={backups}
        appLinks={appLinks}
        dataStat={
          <Suspense
            fallback={
              <DataStat
                db={db}
                metrics={metrics}
                bytes={undefined}
                href={monitoringHref}
              />
            }
          >
            <DataStatLive db={db} metrics={metrics} href={monitoringHref} />
          </Suspense>
        }
      />
      <ExtensionSlots of={{ "database.details": [db.id] }}>
        <SlotPanel
          slot="database.details"
          id={db.id}
          on={{ databaseId: db.id, name: db.name }}
        />
      </ExtensionSlots>
    </div>
  );
}

async function DataStatLive({
  db,
  metrics,
  href,
}: {
  db: DatabaseDTO;
  metrics: ContainerMetrics | null;
  href: string;
}) {
  return (
    <DataStat
      db={db}
      metrics={metrics}
      bytes={await getDatabaseVolumeBytes(db.id)}
      href={href}
    />
  );
}
