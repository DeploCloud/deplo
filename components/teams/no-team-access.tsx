import { useTranslations } from "next-intl";

import { LockedDoorGraphic } from "@/components/art/scenes";
import { TeamLinks, type TeamLink } from "@/components/teams/team-links";

export function NoTeamAccessScreen({ teams }: { teams: TeamLink[] }) {
  const t = useTranslations("teams.noAccess");
  return (
    <div className="mx-auto grid min-h-svh max-w-5xl content-center items-center gap-12 p-6 lg:grid-cols-[22.5rem_minmax(0,1fr)] lg:gap-24">
      <div className="min-w-0 max-lg:mx-auto max-lg:w-full max-lg:max-w-md">
        <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="mt-3 text-sm leading-6 text-balance text-muted-foreground">
          {t("description")}
        </p>
        {teams.length > 0 && (
          <div className="mt-7">
            <TeamLinks teams={teams} />
          </div>
        )}
      </div>
      <LockedDoorGraphic className="h-auto w-full max-lg:order-first max-lg:mx-auto max-lg:max-w-md" />
    </div>
  );
}
