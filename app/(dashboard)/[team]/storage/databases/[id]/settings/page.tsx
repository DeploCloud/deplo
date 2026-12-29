import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Settings2 } from "lucide-react";
import { appsReachingDatabase } from "@/lib/data/databases/usage";
import { getDatabase } from "@/lib/data/databases/rows";
import { listServersForCurrentTeam } from "@/lib/data/servers/roster";
import { isDeploHostServer } from "@/lib/deploy/domains";
import { hasCapability } from "@/lib/membership";
import { SettingsSection } from "@/components/apps/settings/settings-shared";
import { CapabilityFieldset } from "@/components/apps/app-capabilities";
import { DatabaseGeneralSettings } from "@/components/storage/database-general-settings";
import { DatabaseServerCard } from "@/components/shared/server-move-card";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav.label");
  return { title: t("general") };
}

export default async function DatabaseGeneralSettingsPage(
  props: PageProps<"/[team]/storage/databases/[id]/settings">,
) {
  const { id } = await props.params;
  const [db, servers, canConfigure, apps] = await Promise.all([
    getDatabase(id),
    listServersForCurrentTeam(),
    hasCapability("configure_databases"),
    appsReachingDatabase(id),
  ]);
  if (!db) notFound();
  const tn = await getTranslations("shell.nav.label");

  const dbServers = servers
    .filter(
      (s) =>
        Boolean(s.agent?.certFingerprint) && !s.storageOnly && !s.importOnly,
    )
    .map((s) => ({
      id: s.id,
      name: s.name,
      isDeploHost: isDeploHostServer(s),
    }));

  return (
    <section className="flex flex-col gap-4">
      <SettingsSection
        icon={Settings2}
        title={tn("general")}
        docs="databases.settings"
      />
      <CapabilityFieldset cap="configure_databases">
        <DatabaseGeneralSettings db={db} />
      </CapabilityFieldset>
      <DatabaseServerCard
        db={db}
        servers={dbServers}
        apps={apps}
        disabled={!canConfigure}
      />
    </section>
  );
}
