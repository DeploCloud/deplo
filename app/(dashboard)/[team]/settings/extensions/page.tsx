import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ExtensionSettingsPanel } from "@/components/settings/extensions/settings-panel";
import { listConfigurableExtensions } from "@/lib/data/extension-packages";
import { isInstanceAdmin } from "@/lib/membership";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav");
  return {
    title: t("group.settingsSection", { section: t("label.extensions") }),
  };
}

// For a person given an extension's settings; an instance admin has them on the Platform page.
export default async function ExtensionSettingsPage(
  props: PageProps<"/[team]/settings/extensions">,
) {
  if (await isInstanceAdmin()) {
    const { team } = await props.params;
    redirect(`/${team}/settings/platform?tab=extensions`);
  }
  const extensions = await listConfigurableExtensions();
  if (extensions.length === 0) notFound();
  return <ExtensionSettingsPanel extensions={extensions} />;
}
