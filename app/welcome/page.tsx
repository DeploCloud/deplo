import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/auth/current-user";
import { instanceHome } from "@/lib/data/extensions/pages";
import { isInstanceAdmin } from "@/lib/membership";
import { listMyTeams, mayCreateTeams } from "@/lib/data/teams";
import { myClosingTeams } from "@/lib/data/team-lifecycle/closure";
import { NoActiveServicesScreen } from "@/components/teams/no-active-services";
import { staffLockScreen } from "@/components/teams/team-gate";
import { AuthChrome } from "@/components/auth/auth-chrome";
import { WelcomeCreateTeam } from "@/components/teams/welcome-create-team";
import { AuthFrame } from "@/components/auth/auth-frame";

export async function generateMetadata() {
  const t = await getTranslations("auth.welcome");
  return { title: t("metaTitle") };
}

export default async function WelcomePage() {
  const user = await requireUser();
  const teams = await listMyTeams();
  if (teams.length > 0 || (await instanceHome())) redirect("/");
  // Before mayCreateTeams: an admin without 2FA counts as none, and needs the way to turn it on.
  const staffLock = await staffLockScreen(user.id);
  if (staffLock) return staffLock;
  // With Origin a customer gets teams from the provider, so there is nothing to create here.
  const closing = await myClosingTeams();
  const admin = await isInstanceAdmin();
  if ((closing.length > 0 && !admin) || !(await mayCreateTeams()))
    return <NoActiveServicesScreen />;
  return (
    <AuthFrame>
      <AuthChrome />
      <div className="relative z-10 flex w-full justify-center">
        <WelcomeCreateTeam userName={user.name} closing={closing} />
      </div>
    </AuthFrame>
  );
}
