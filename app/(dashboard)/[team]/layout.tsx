import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/current-user";
import { getTeamIdentity, listMyTeams } from "@/lib/data/teams";
import { reachableCapabilities, isInstanceAdmin } from "@/lib/membership";
import { getBreadcrumbGraph } from "@/lib/data/breadcrumb";
import { takeoverBlocksDashboard } from "@/lib/data/takeover";
import { userHasPasskey } from "@/lib/passkey-policy";
import { AppShell } from "@/components/layout/app-shell";
import {
  lockedTeamScreen,
  wrongTeamScreen,
} from "@/components/teams/team-gate";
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
  const wrongTeam = wrongTeamScreen(teams, addressed);
  if (wrongTeam) return wrongTeam;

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
    return lockedTeamScreen(e, user, teams);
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
