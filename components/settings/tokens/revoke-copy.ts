import type { createTranslator } from "next-intl";

import type { TokenTeam } from "@/lib/data/tokens/reach";
import type { Messages } from "@/lib/i18n/catalog";
import type { Formats } from "@/lib/i18n/format";

interface RevokeCopyInput {
  teams: TokenTeam[];
  activeTeamId: string;
  scoped: boolean;
}

function othersOf({ teams, activeTeamId, scoped }: RevokeCopyInput): string[] {
  if (!scoped) return [];
  return teams.filter((t) => t.id !== activeTeamId).map((t) => t.name);
}

export function revokeDescription(
  t: ReturnType<typeof createTranslator<Messages, "tokens.revoke">>,
  f: Formats,
  input: RevokeCopyInput,
): string {
  const others = othersOf(input);
  return others.length > 0
    ? t("consequenceTeams", { teams: f.list(others) })
    : t("consequence");
}
