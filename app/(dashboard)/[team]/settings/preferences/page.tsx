import { PageHeader } from "@/components/shared/page-header";
import { PreferencesPanel } from "@/components/settings/preferences-panel";
import { getCurrentUser } from "@/lib/auth/current-user";
import { automaticLocale } from "@/lib/i18n/request";

export const metadata = { title: "Settings · Preferences" };

export default async function SettingsPreferencesPage() {
  const [user, automatic] = await Promise.all([
    getCurrentUser(),
    automaticLocale(),
  ]);
  return (
    <div className="space-y-6">
      <PageHeader
        docs="team.preferences"
        title="Preferences"
        description="How Deplo looks and behaves for you."
      />
      <PreferencesPanel
        language={{ locale: user?.locale ?? null, automatic }}
      />
    </div>
  );
}
