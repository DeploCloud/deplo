import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Cpu } from "lucide-react";
import { getDatabase } from "@/lib/data/databases/rows";
import { getDatabaseMetricsHistory } from "@/lib/data/monitoring/containers";
import { listServers } from "@/lib/data/servers/roster";
import { canMountHostVolumes, hasCapability } from "@/lib/membership";
import { serverLabel } from "@/lib/utils";
import { SettingsSection } from "@/components/apps/settings/settings-shared";
import { CapabilityFieldset } from "@/components/apps/app-capabilities";
import { ResourceLimitsForm } from "@/components/apps/settings/resource-limits-form/resource-limits-form";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav.label");
  return { title: t("resources") };
}

export default async function DatabaseResourcesSettingsPage(
  props: PageProps<"/[team]/storage/databases/[id]/settings/resources">,
) {
  const { id } = await props.params;
  const db = await getDatabase(id);
  if (!db) notFound();

  const [servers, canViewMetrics, canProtectFromOom] = await Promise.all([
    listServers(),
    hasCapability("view_metrics"),
    canMountHostVolumes(),
  ]);
  const server = servers.find((s) => s.id === db.serverId);
  const usage = canViewMetrics ? await getDatabaseMetricsHistory(db.id) : null;
  const t = await getTranslations("databases.pages");
  const tn = await getTranslations("shell.nav.label");

  return (
    <section className="flex flex-col gap-4">
      <SettingsSection
        icon={Cpu}
        title={tn("resources")}
        docs="resources.overview"
        info={t("resourcesInfo")}
      />
      {(db.type === "mysql" || db.type === "mariadb") && (
        <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">
          {t.rich("mysqlMemory", {
            engine: db.type === "mysql" ? "MySQL" : "MariaDB",
            strong: (c) => (
              <strong className="font-medium text-foreground">{c}</strong>
            ),
          })}
        </p>
      )}
      <CapabilityFieldset cap="configure_databases">
        <ResourceLimitsForm
          kind="database"
          id={db.id}
          resources={db.resources}
          host={
            server
              ? {
                  name: serverLabel(server),
                  memoryMb: server.memoryMb,
                  cpuCores: server.cpuCores,
                }
              : null
          }
          usage={usage}
          canProtectFromOom={canProtectFromOom}
        />
      </CapabilityFieldset>
    </section>
  );
}
