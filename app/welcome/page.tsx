import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/auth/current-user";
import { listMyTeams } from "@/lib/data/teams";
import { inClosingTeam } from "@/lib/data/team-lifecycle/closure";
import { NoActiveServicesScreen } from "@/components/teams/no-active-services";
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
  if (teams.length > 0) redirect("/");
  if (await inClosingTeam()) return <NoActiveServicesScreen />;
  return (
    <AuthFrame>
      <AuthChrome />
      <div className="relative z-10 flex w-full justify-center">
        <WelcomeCreateTeam userName={user.name} />
      </div>
    </AuthFrame>
  );
}
