import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { LIMITS } from "@deplocloud/sdk/package";

import { ExtensionsTab } from "@/components/settings/extensions/extensions-tab";
import {
  ExtensionsHeader,
  ExtensionSettingsPanel,
} from "@/components/settings/extensions/settings-panel";
import { betaFeaturesOn } from "@/lib/data/beta-features/settings";
import { listConfigurableExtensions } from "@/lib/data/extension-packages";
import { isInstanceAdmin } from "@/lib/membership";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav");
  return {
    title: t("group.settingsSection", { section: t("label.extensions") }),
  };
}

// An instance admin manages every extension here; a person given one's settings finds those alone.
export default async function ExtensionSettingsPage() {
  if (await isInstanceAdmin()) {
    if (!(await betaFeaturesOn())) notFound();
    return (
      <div className="space-y-3">
        <ExtensionsHeader />
        <ExtensionsTab maxBytes={LIMITS.archive} />
      </div>
    );
  }
  const extensions = await listConfigurableExtensions();
  if (extensions.length === 0) notFound();
  return <ExtensionSettingsPanel extensions={extensions} />;
}
