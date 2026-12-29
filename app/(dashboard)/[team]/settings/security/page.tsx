import { getLocale, getTranslations } from "next-intl/server";

import { getCurrentUser } from "@/lib/auth/current-user";
import { twoFactorMandateForCurrentUser } from "@/lib/membership";
import {
  passkeyCountsForThisRequest,
  userHasPasskey,
} from "@/lib/passkey-policy";
import { passkeyRelyingParty, publicBaseUrl } from "@/lib/public-url";
import { listMySessions } from "@/lib/data/account/sessions";
import { listMyPasskeys } from "@/lib/data/account/passkeys";
import { PageHeader } from "@/components/shared/page-header";
import { SecurityTabs } from "@/components/settings/security/security-tabs";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav");
  return {
    title: t("group.settingsSection", { section: t("label.security") }),
  };
}

export default async function SettingsSecurityPage() {
  const [user, requiredBy, sessions, passkeys] = await Promise.all([
    getCurrentUser(),
    twoFactorMandateForCurrentUser(),
    listMySessions(),
    listMyPasskeys(),
  ]);
  const hasPasskey = user ? await userHasPasskey(user.id) : false;
  const passkeyStanding = !hasPasskey
    ? ("none" as const)
    : (await passkeyCountsForThisRequest())
      ? ("carrying" as const)
      : ("idle" as const);
  const rp = passkeyRelyingParty();
  const t = await getTranslations("security.page");

  return (
    <div className="space-y-3">
      <PageHeader
        docs="team.security"
        title={t("title")}
        description={t("description")}
      />
      {user && (
        <SecurityTabs
          twoFactorEnabled={user.twoFactorEnabled}
          requiredBy={
            hasPasskey || !requiredBy ? null : requiredBy(await getLocale())
          }
          passkeyStanding={passkeyStanding}
          passkeys={passkeys}
          sessions={sessions}
          panelUrl={publicBaseUrl()}
          rpId={rp?.rpId ?? null}
        />
      )}
    </div>
  );
}
