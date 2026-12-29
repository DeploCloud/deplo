import { useTranslations } from "next-intl";

import { PageHeader } from "@/components/shared/page-header";
import { AccountPanelSkeleton } from "@/components/settings/account/account-panel-skeleton";

export default function Loading() {
  const t = useTranslations("account.page");
  return (
    <div className="space-y-6" aria-busy aria-label={t("loading")}>
      <PageHeader
        docs="team.security"
        title={t("title")}
        description={t("description")}
      />
      <AccountPanelSkeleton />
    </div>
  );
}
