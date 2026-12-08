import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/auth/current-user";
import { listMyTeams } from "@/lib/data/teams";
import { AuthChrome } from "@/components/auth/auth-chrome";
import { WelcomeCreateTeam } from "@/components/teams/welcome-create-team";

export async function generateMetadata() {
  const t = await getTranslations("auth.welcome");
  return { title: t("metaTitle") };
}

export default async function WelcomePage() {
  const user = await requireUser();
  const teams = await listMyTeams();
  if (teams.length > 0) redirect("/");
  return (
    <div className="relative grid min-h-dvh place-items-center px-4 pt-10 pb-16">
      <div className="deplo-grid-bg pointer-events-none absolute inset-0" />
      <AuthChrome />
      <div className="relative z-10 flex w-full justify-center">
        <WelcomeCreateTeam userName={user.name} />
      </div>
    </div>
  );
}
