import { getTranslations } from "next-intl/server";

import { hasCapability, reachesWholeTeam } from "@/lib/membership";
import { teamResources } from "@/lib/data/quotas/resources";
import { OutsideYourAccess } from "@/components/shared/outside-your-access";
import { ResourcesPanel } from "@/components/settings/resources/resources-panel";
import { ResourcesLockedArt } from "@/components/art/access";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav");
  return {
    title: t("group.settingsSection", { section: t("label.resources") }),
  };
}

export default async function SettingsResourcesPage() {
  const t = await getTranslations("teams.resources");
  if (!(await reachesWholeTeam()))
    return (
      <OutsideYourAccess
        graphic={<ResourcesLockedArt />}
        title={t("title")}
        description={t("description")}
        what={t("outsideWhat")}
      />
    );
  const [resources, canApps, canDatabases] = await Promise.all([
    teamResources(),
    hasCapability("configure_apps"),
    hasCapability("configure_databases"),
  ]);
  return (
    <ResourcesPanel
      resources={resources}
      canApps={canApps}
      canDatabases={canDatabases}
    />
  );
}
