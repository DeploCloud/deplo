import { getTranslations } from "next-intl/server";

import { getCurrentUser } from "@/lib/auth/current-user";
import { listMyPasskeys } from "@/lib/data/account/passkeys";
import { listMySessions } from "@/lib/data/account/sessions";
import { PageHeader } from "@/components/shared/page-header";
import { AccountPanel } from "@/components/settings/account/account-panel";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav");
  return {
    title: t("group.settingsSection", { section: t("label.account") }),
  };
}

export default async function SettingsAccountPage() {
  const [user, passkeys, sessions] = await Promise.all([
    getCurrentUser(),
    listMyPasskeys(),
    listMySessions(),
  ]);
  const t = await getTranslations("account.page");

  return (
    <div className="space-y-6">
      <PageHeader
        docs="team.security"
        title={t("title")}
        description={t("description")}
      />
      {user && (
        <AccountPanel
          user={user}
          passkeys={passkeys.length}
          sessions={sessions.length}
        />
      )}
    </div>
  );
}
