import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Network } from "lucide-react";
import { getDatabase } from "@/lib/data/databases/rows";
import { canExposePorts, hasCapability } from "@/lib/membership";
import { dedicatedIpHint } from "@/lib/data/quotas/quota";
import { SettingsSection } from "@/components/apps/settings/settings-shared";
import { DatabaseConnectionSettings } from "@/components/storage/database-connection-settings";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav.label");
  return { title: t("connection") };
}

export default async function DatabaseConnectionSettingsPage(
  props: PageProps<"/[team]/storage/databases/[id]/settings/connection">,
) {
  const { id } = await props.params;
  const [db, canConfigure] = await Promise.all([
    getDatabase(id),
    hasCapability("configure_databases"),
  ]);
  if (!db) notFound();
  const mayExposePorts = await canExposePorts({
    serverId: db.serverId,
    id: db.id,
  });
  const t = await getTranslations("databases.pages");
  const tn = await getTranslations("shell.nav.label");

  return (
    <section className="space-y-4">
      <SettingsSection
        icon={Network}
        title={tn("connection")}
        docs="databases.connect"
        info={t("connectionInfo")}
      />
      <DatabaseConnectionSettings
        db={db}
        canExposePorts={mayExposePorts}
        needsDedicatedIp={await dedicatedIpHint(db.teamId, mayExposePorts, {
          serverId: db.serverId,
          id: db.id,
        })}
        canConfigure={canConfigure}
      />
    </section>
  );
}
