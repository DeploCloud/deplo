import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";

import { FinishSetupScreen } from "@/components/auth/finish-setup-screen";
import { MoveBanner } from "@/components/deplo-move/frozen-banner";
import { InstanceShell } from "@/components/layout/instance-shell";
import { TwoFactorLockScreen } from "@/components/settings/security/two-factor-lock-screen";
import { requireUser } from "@/lib/auth/current-user";
import {
  instanceAreaLock,
  listInstancePages,
} from "@/lib/data/extensions/pages";
import { mayCreateTeams } from "@/lib/data/teams";
import {
  getActiveTeamId,
  isInstanceAdmin,
  teamsForUser,
} from "@/lib/membership";
import { userHasPasskey } from "@/lib/passkey-policy";

// Pages of extensions that live in no team: the person here may have none.
export default async function InstanceLayout(
  props: LayoutProps<"/extensions">,
) {
  const user = await requireUser();
  const lock = await instanceAreaLock(user.id);
  if (lock === "password") return <FinishSetupScreen email={user.email} />;
  if (lock === "twoFactor")
    return (
      <TwoFactorLockScreen staff hasPasskey={await userHasPasskey(user.id)} />
    );
  const pages = await listInstancePages(await getLocale());
  if (pages.length === 0) notFound();
  const [teams, active, canCreateTeam, isAdmin] = await Promise.all([
    teamsForUser(user.id),
    getActiveTeamId(),
    mayCreateTeams(),
    isInstanceAdmin(),
  ]);
  const team = teams.find((t) => t.id === active) ?? teams[0];
  return (
    <InstanceShell
      user={user}
      pages={pages}
      teamHref={team ? `/${team.slug}` : null}
      teamName={team?.name}
      canCreateTeam={canCreateTeam}
      isAdmin={isAdmin}
      banner={<MoveBanner />}
    >
      {props.children}
    </InstanceShell>
  );
}
