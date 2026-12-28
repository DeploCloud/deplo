import { getTranslations } from "next-intl/server";

import { reachesWholeTeam } from "@/lib/membership";
import { listRegistries } from "@/lib/data/registries";
import { OutsideYourAccess } from "@/components/shared/outside-your-access";
import { RegistriesPanel } from "@/components/settings/registries-panel";
import { RegistriesLockedArt } from "@/components/art/access";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav");
  return {
    title: t("group.settingsSection", { section: t("label.registries") }),
  };
}

export default async function SettingsRegistriesPage() {
  if (!(await reachesWholeTeam())) {
    const t = await getTranslations("integrations.registries");
    return (
      <OutsideYourAccess
        graphic={<RegistriesLockedArt />}
        title={t("title")}
        description={t("description")}
        what={t("title")}
      />
    );
  }
  const registries = await listRegistries();

  return <RegistriesPanel registries={registries} />;
}
