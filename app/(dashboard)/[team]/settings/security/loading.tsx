import { useTranslations } from "next-intl";

import { PageHeader } from "@/components/shared/page-header";
import { SecurityTabs } from "@/components/settings/security/security-tabs";

export default function Loading() {
  const t = useTranslations("security.page");
  return (
    <div className="space-y-3" aria-busy>
      <PageHeader
        docs="team.security"
        title={t("title")}
        description={t("description")}
      />
      <SecurityTabs
        loading
        twoFactorEnabled={false}
        requiredBy={null}
        passkeyStanding="none"
        passkeys={[]}
        sessions={[]}
        panelUrl={null}
        rpId={null}
      />
    </div>
  );
}
