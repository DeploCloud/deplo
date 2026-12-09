import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Cpu } from "lucide-react";
import { getAppBySlug } from "@/lib/data/apps/listing";
import { getAppMetricsHistory } from "@/lib/data/container-metrics";
import { hasAppCapability } from "@/lib/data/node-access";
import { listServers } from "@/lib/data/servers/roster";
import { canMountHostVolumes } from "@/lib/membership";
import { serverLabel, usesComposeStack } from "@/lib/utils";
import { SettingsSection } from "@/components/apps/settings/settings-shared";
import { ResourceLimitsForm } from "@/components/apps/settings/resource-limits-form/resource-limits-form";
import { CapabilityFieldset } from "@/components/apps/app-capabilities";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav.label");
  return { title: t("resources") };
}

export default async function AppResourcesSettingsPage(
  props: PageProps<"/[team]/apps/[slug]/settings/resources">,
) {
  const { slug } = await props.params;
  const project = await getAppBySlug(slug);
  if (!project) notFound();

  const [servers, canViewMetrics, canProtectFromOom] = await Promise.all([
    listServers(),
    hasAppCapability(project.id, "view_metrics"),
    canMountHostVolumes(),
  ]);
  const server = servers.find((s) => s.id === project.serverId);
  const usage = canViewMetrics ? await getAppMetricsHistory(project.id) : null;
  const t = await getTranslations("shell.nav.label");
  const ts = await getTranslations("appSettings.sections");

  return (
    <section className="space-y-4">
      <SettingsSection
        icon={Cpu}
        title={t("resources")}
        docs="resources.overview"
        info={ts("resourcesInfo")}
      />
      <CapabilityFieldset cap="configure_apps">
        <ResourceLimitsForm
          kind="app"
          id={project.id}
          resources={project.resources}
          isComposeStack={usesComposeStack(project)}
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
