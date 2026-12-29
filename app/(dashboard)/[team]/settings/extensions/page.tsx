import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { LIMITS } from "@deplocloud/sdk/package";

import {
  ExtensionRows,
  ExtensionsHeader,
} from "@/components/settings/extensions/extension-list";
import { ExtensionsTab } from "@/components/settings/extensions/extensions-tab";
import { uploadsUnavailable } from "@/lib/data/beta-features/catalog";
import { betaFeatureOn } from "@/lib/data/beta-features/settings";
import { listConfigurableExtensions } from "@/lib/data/extensions/packages";
import { runWithLocale } from "@/lib/i18n/request-locale";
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
    if (!(await betaFeatureOn("extensions"))) notFound();
    return (
      <ExtensionsTab
        maxBytes={LIMITS.archive}
        canUpload={!(await uploadsUnavailable())}
      />
    );
  }
  const extensions = await runWithLocale(
    await getLocale(),
    listConfigurableExtensions,
  );
  if (extensions.length === 0) notFound();
  return (
    <div className="space-y-4">
      <ExtensionsHeader />
      <ExtensionRows extensions={extensions} />
    </div>
  );
}
