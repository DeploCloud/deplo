import { redirect } from "next/navigation";

import { requireUser } from "@/lib/auth/current-user";
import { getTeamIdentity, listMyTeams } from "@/lib/data/teams";
import {
  lockedTeamScreen,
  staffLockScreen,
  wrongTeamScreen,
} from "@/components/teams/team-gate";
import { NavigationHistoryTracker } from "@/components/layout/navigation-history";
import { FocusBackdrop } from "@/components/apps/new-app-wizard/focus-frame";

export default async function FocusLayout(props: LayoutProps<"/[team]">) {
  const { team: addressed } = await props.params;
  const children = props.children;
  const user = await requireUser();
  const staffLock = await staffLockScreen(user.id);
  if (staffLock) return staffLock;
  const teams = await listMyTeams();
  if (teams.length === 0) redirect("/welcome");
  const wrongTeam = wrongTeamScreen(teams, addressed, "/new");
  if (wrongTeam) return wrongTeam;

  try {
    await getTeamIdentity();
  } catch (e) {
    return lockedTeamScreen(e, user, teams);
  }

  return (
    <FocusBackdrop>
      <NavigationHistoryTracker />
      {children}
    </FocusBackdrop>
  );
}
