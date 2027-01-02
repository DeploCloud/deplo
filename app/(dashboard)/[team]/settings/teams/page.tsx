import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { isInstanceAdmin } from "@/lib/membership";
import { listInstanceTeams } from "@/lib/data/team-lifecycle/list";
import { teamClosureGraceDays } from "@/lib/data/team-lifecycle/closure";
import { isOriginProfile } from "@/lib/data/origin/profile";
import { TeamsPanel } from "@/components/settings/teams/teams-panel";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav");
  return { title: t("group.settingsSection", { section: t("label.teams") }) };
}

export default async function SettingsTeamsPage() {
  if (!(await isInstanceAdmin())) notFound();
  const [teams, graceDays, hasOrigin] = await Promise.all([
    listInstanceTeams(),
    teamClosureGraceDays(),
    isOriginProfile(),
  ]);
  return (
    <TeamsPanel teams={teams} graceDays={graceDays} hasOrigin={hasOrigin} />
  );
}
