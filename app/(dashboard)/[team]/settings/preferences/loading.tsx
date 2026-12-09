import { useTranslations } from "next-intl";

import { PageHeader } from "@/components/shared/page-header";
import { PreferencesPanel } from "@/components/settings/preferences-panel";

// Nothing on the page waits for the server, so the loading state is the page itself.
export default function Loading() {
  const t = useTranslations("account.preferences");
  return (
    <div className="space-y-6" aria-busy aria-label={t("loading")}>
      <PageHeader
        docs="team.preferences"
        title={t("title")}
        description={t("description")}
      />
      <PreferencesPanel />
    </div>
  );
}
