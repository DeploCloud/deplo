import { PageHeader } from "@/components/shared/page-header";
import { PreferencesPanel } from "@/components/settings/preferences-panel";

// Nothing on the page waits for the server, so the loading state is the page itself.
export default function Loading() {
  return (
    <div className="space-y-6" aria-busy aria-label="Loading preferences">
      <PageHeader
        docs="team.preferences"
        title="Preferences"
        description="How Deplo looks and behaves for you."
      />
      <PreferencesPanel />
    </div>
  );
}
