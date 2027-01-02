import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { hasCapability, reachesWholeTeam } from "@/lib/membership";
import { hasTeamResources, teamResources } from "@/lib/data/quotas/resources";
import { OutsideYourAccess } from "@/components/shared/outside-your-access";
import { ResourcesPanel } from "@/components/settings/resources/resources-panel";
import { ResourcesLockedArt } from "@/components/art/access";
import { teamNetwork } from "@/lib/data/ip-pool/pool";
import { teamSubnets } from "@/lib/data/ip-pool/subnets";
import { isOriginProfile } from "@/lib/data/origin/profile";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav");
  return {
    title: t("group.settingsSection", { section: t("label.resources") }),
  };
}

export default async function SettingsResourcesPage() {
  if (!(await hasTeamResources())) notFound();
  const t = await getTranslations("teams.resources");
  if (!(await reachesWholeTeam()))
    return (
      <OutsideYourAccess
        graphic={<ResourcesLockedArt />}
        title={t("title")}
        description={t("description")}
      />
    );
  const [resources, canApps, network, subnets, hasOrigin] = await Promise.all([
    teamResources(),
    hasCapability("configure_apps"),
    teamNetwork(),
    teamSubnets(),
    isOriginProfile(),
  ]);
  return (
    <ResourcesPanel
      resources={resources}
      canApps={canApps}
      network={
        hasOrigin || network.addresses.length || subnets.length
          ? { ...network, subnets, hasOrigin }
          : null
      }
    />
  );
}
