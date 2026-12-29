import "server-only";

import { cookies, headers } from "next/headers";
import { cache } from "@/lib/request-cache";
import { getCurrentUser } from "../auth/current-user";
import { currentIdentity } from "../auth/request-context";
import { ACTIVE_TEAM_COOKIE, pickActiveTeam, TEAM_HEADER } from "../team-path";
import { teamsForUser } from "./teams";
import { extensionAlone } from "./token-clamp";

export const getActiveTeamId = cache(async (): Promise<string | null> => {
  const user = await getCurrentUser();
  if (!user) {
    const alone = extensionAlone();
    // A badge with no Capability is in no team: many reads ask only for one.
    return alone?.badge.capability ? alone.teamId || null : null;
  }
  const teams = await teamsForUser(user.id);
  if (teams.length === 0) return null;
  const override = currentIdentity();
  if (override) {
    if (!teams.some((t) => t.id === override.teamId))
      throw new Error(
        "This request is scoped to a team the user no longer belongs to.",
      );
    return override.teamId;
  }
  const store = await cookies();
  return pickActiveTeam(
    teams,
    (await headers()).get(TEAM_HEADER),
    store.get(ACTIVE_TEAM_COOKIE)?.value,
  ).id;
});
