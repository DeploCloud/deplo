import { getTranslations } from "next-intl/server";

import { listRegistries } from "@/lib/data/registries";
import { RegistriesPanel } from "@/components/settings/registries-panel";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav");
  return {
    title: t("group.settingsSection", { section: t("label.registries") }),
  };
}

export default async function SettingsRegistriesPage() {
  const registries = await listRegistries();

  return <RegistriesPanel registries={registries} />;
}
