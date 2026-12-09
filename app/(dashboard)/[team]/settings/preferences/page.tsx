import { getTranslations } from "next-intl/server";

import { PageHeader } from "@/components/shared/page-header";
import { PreferencesPanel } from "@/components/settings/preferences-panel";
import { getCurrentUser } from "@/lib/auth/current-user";
import { automaticLocale } from "@/lib/i18n/request";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav");
  return {
    title: t("group.settingsSection", { section: t("label.preferences") }),
  };
}

export default async function SettingsPreferencesPage() {
  const [user, automatic] = await Promise.all([
    getCurrentUser(),
    automaticLocale(),
  ]);
  const t = await getTranslations("account.preferences");
  return (
    <div className="space-y-6">
      <PageHeader
        docs="team.preferences"
        title={t("title")}
        description={t("description")}
      />
      <PreferencesPanel
        language={{ locale: user?.locale ?? null, automatic }}
      />
    </div>
  );
}
