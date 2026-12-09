import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/current-user";
import { getTeamIdentity, listMyTeams } from "@/lib/data/teams";
import {
  reachableCapabilities,
  isInstanceAdmin,
  PasswordChangeRequiredError,
  TwoFactorRequiredError,
} from "@/lib/membership";
import { getBreadcrumbGraph } from "@/lib/data/breadcrumb";
import { takeoverBlocksDashboard } from "@/lib/data/takeover";
import { userHasPasskey } from "@/lib/passkey-policy";
import { AppShell } from "@/components/layout/app-shell";
import { FinishSetupScreen } from "@/components/auth/finish-setup-screen";
import { TwoFactorLockScreen } from "@/components/settings/security/two-factor-lock-screen";
import { NoTeamAccessScreen } from "@/components/teams/no-team-access";
import { UnusableAgentsBanner } from "@/components/servers/unusable-agents-banner";
import { MoveBanner } from "@/components/deplo-move/frozen-banner";

export default async function DashboardLayout(props: LayoutProps<"/[team]">) {
  const { team: addressed } = await props.params;
  const children = props.children;
  const user = await requireUser();
  const [takeover, teams] = await Promise.all([
    takeoverBlocksDashboard(),
    listMyTeams(),
  ]);
  if (takeover) redirect("/takeover");
  if (teams.length === 0) redirect("/welcome");
  if (!teams.some((t) => t.slug === addressed)) {
    const byId = teams.find((t) => t.id === addressed);
    if (byId) redirect(`/${byId.slug}`);
    return <NoTeamAccessScreen teams={teams} />;
  }

  let team, capabilities, isAdmin, breadcrumb, hasPasskey;
  try {
    [team, capabilities, isAdmin, breadcrumb, hasPasskey] = await Promise.all([
      getTeamIdentity(),
      reachableCapabilities(),
      isInstanceAdmin(),
      getBreadcrumbGraph(),
      userHasPasskey(user.id),
    ]);
  } catch (e) {
    if (e instanceof PasswordChangeRequiredError)
      return <FinishSetupScreen email={user.email} />;
    if (e instanceof TwoFactorRequiredError)
      return (
        <TwoFactorLockScreen
          reason={e.reason}
          hasPasskey={await userHasPasskey(user.id)}
          otherTeams={teams
            .filter((t) => t.id !== e.teamId)
            .map((t) => ({
              id: t.id,
              name: t.name,
              slug: t.slug,
              avatarUrl: t.avatarUrl,
            }))}
        />
      );
    throw e;
  }

  return (
    <AppShell
      user={user}
      team={team}
      teams={teams}
      breadcrumb={breadcrumb}
      capabilities={capabilities}
      isAdmin={isAdmin}
      hasPasskey={hasPasskey}
      banner={
        <>
          <MoveBanner />
          {isAdmin && <UnusableAgentsBanner />}
        </>
      }
    >
      {children}
    </AppShell>
  );
}
