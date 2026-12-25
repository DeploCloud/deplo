import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { isInstanceAdmin } from "@/lib/membership";
import { listInstanceTeams } from "@/lib/data/team-lifecycle/list";
import { teamClosureGraceDays } from "@/lib/data/team-lifecycle/closure";
import { TeamsPanel } from "@/components/settings/teams/teams-panel";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav");
  return { title: t("group.settingsSection", { section: t("label.teams") }) };
}

export default async function SettingsTeamsPage() {
  if (!(await isInstanceAdmin())) notFound();
  const [teams, graceDays] = await Promise.all([
    listInstanceTeams(),
    teamClosureGraceDays(),
  ]);
  return <TeamsPanel teams={teams} graceDays={graceDays} />;
}
