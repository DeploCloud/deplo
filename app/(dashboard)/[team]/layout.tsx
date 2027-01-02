import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { requireUser } from "@/lib/auth/current-user";
import { getTeamIdentity, listMyTeams, mayCreateTeams } from "@/lib/data/teams";
import { reachableCapabilities, isInstanceAdmin } from "@/lib/membership";
import { getBreadcrumbGraph } from "@/lib/data/breadcrumb";
import {
  listExtensionPages,
  listInstancePages,
} from "@/lib/data/extensions/pages";
import { listSlots } from "@/lib/data/extensions/slots";
import { configuresExtensions } from "@/lib/data/extensions/packages";
import { EXTENSION_SETTINGS_NAV } from "@/lib/extensions/settings-permission";
import { takeoverBlocksDashboard } from "@/lib/data/takeover";
import { userHasPasskey } from "@/lib/passkey-policy";
import { AppShell } from "@/components/layout/app-shell";
import { LoginLinkToast } from "@/components/shared/login-link-toast";
import { SERVER_LOAD_NAV } from "@/components/layout/nav-config/main-nav";
import {
  ORIGIN_NAV,
  RESOURCES_NAV,
} from "@/components/layout/nav-config/settings-nav";
import {
  lockedTeamScreen,
  staffLockScreen,
  wrongTeamScreen,
} from "@/components/teams/team-gate";
import { UnusableAgentsBanner } from "@/components/servers/unusable-agents-banner";
import { MoveBanner } from "@/components/deplo-move/frozen-banner";
import { activeTeamLifecycle } from "@/lib/data/team-lifecycle/ceiling";
import { isOriginProfile } from "@/lib/data/origin/profile";
import { announcesV1, showV1News } from "@/lib/data/updates/v1-news";
import { hasTeamResources } from "@/lib/data/quotas/resources";
import { V1News } from "@/components/updates/v1-news";
import { TeamPlanProvider } from "@/components/teams/team-plan";
import { TeamStateBanner } from "@/components/teams/team-state-banner";

export default async function DashboardLayout(props: LayoutProps<"/[team]">) {
  const { team: addressed } = await props.params;
  const children = props.children;
  const user = await requireUser();
  const staffLock = await staffLockScreen(user.id);
  if (staffLock) return staffLock;
  const [takeover, teams] = await Promise.all([
    takeoverBlocksDashboard(),
    listMyTeams(),
  ]);
  if (takeover) redirect("/takeover");
  if (teams.length === 0) redirect("/welcome");
  const wrongTeam = wrongTeamScreen(teams, addressed);
  if (wrongTeam) return wrongTeam;

  let team,
    capabilities,
    isAdmin,
    breadcrumb,
    hasPasskey,
    extensionPages,
    instancePages,
    search,
    configures,
    life,
    canCreateTeam,
    hasOrigin,
    resources,
    v1News,
    announceV1;
  try {
    [
      team,
      capabilities,
      isAdmin,
      breadcrumb,
      hasPasskey,
      extensionPages,
      instancePages,
      search,
      configures,
      life,
      canCreateTeam,
      hasOrigin,
      resources,
      v1News,
      announceV1,
    ] = await Promise.all([
      getTeamIdentity(),
      reachableCapabilities(),
      isInstanceAdmin(),
      getBreadcrumbGraph(),
      userHasPasskey(user.id),
      listExtensionPages(await getLocale()),
      listInstancePages(await getLocale()),
      listSlots("search", [], await getLocale()),
      configuresExtensions(),
      activeTeamLifecycle(),
      mayCreateTeams(),
      isOriginProfile(),
      hasTeamResources(),
      showV1News(),
      announcesV1(),
    ]);
  } catch (e) {
    return (
      <>
        <LoginLinkToast user={user} />
        {await lockedTeamScreen(e, user, teams)}
      </>
    );
  }

  return (
    <TeamPlanProvider
      outsidePlan={life.outsidePlan}
      canCreateTeam={canCreateTeam}
      serverChoice={life.serverChoice}
      hasOrigin={hasOrigin}
    >
      <AppShell
        user={user}
        team={team}
        teams={teams}
        breadcrumb={breadcrumb}
        capabilities={[
          ...capabilities,
          ...(configures ? [EXTENSION_SETTINGS_NAV] : []),
          ...(!hasOrigin || isAdmin ? [SERVER_LOAD_NAV] : []),
          ...(resources ? [RESOURCES_NAV] : []),
          // The profile's extension has a log search of its own.
          ...(hasOrigin && !instancePages.some((e) => e.profile)
            ? [ORIGIN_NAV]
            : []),
        ]}
        isAdmin={isAdmin}
        hasPasskey={hasPasskey}
        announceV1={announceV1}
        extensionPages={extensionPages}
        instancePages={instancePages}
        extensionSlots={{ search }}
        banner={
          <>
            <TeamStateBanner suspended={life.suspended} payUrl={life.payUrl} />
            <MoveBanner />
            {isAdmin && <UnusableAgentsBanner />}
          </>
        }
      >
        {children}
      </AppShell>
      {v1News && <V1News />}
    </TeamPlanProvider>
  );
}
