import { PageHeader } from "@/components/shared/page-header";
import { PreferencesPanel } from "@/components/settings/preferences-panel";

export const metadata = { title: "Settings · Preferences" };

export default function SettingsPreferencesPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        docs="team.preferences"
        title="Preferences"
        description="How Deplo looks and behaves for you."
      />
      <PreferencesPanel />
    </div>
  );
}
