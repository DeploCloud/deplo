import type { createTranslator } from "next-intl";

import type { Messages } from "@/lib/i18n/catalog";

// tokens.scope, from useTranslations or a test's createTranslator.
export type ScopeWords = ReturnType<
  typeof createTranslator<Messages, "tokens.scope">
>;

interface ScopeIds {
  teamIds: string[];
  projectIds: string[];
  folderIds: string[];
  appIds: string[];
}

/** "2 teams, 1 app": each kind a selection holds, counted. */
export function scopeCounts(t: ScopeWords, ids: ScopeIds): string {
  const parts: string[] = [];
  if (ids.teamIds.length) parts.push(t("teams", { count: ids.teamIds.length }));
  if (ids.projectIds.length)
    parts.push(t("projects", { count: ids.projectIds.length }));
  if (ids.folderIds.length)
    parts.push(t("folders", { count: ids.folderIds.length }));
  if (ids.appIds.length) parts.push(t("apps", { count: ids.appIds.length }));
  return parts.join(", ");
}

export function scopeLabel(
  t: ScopeWords,
  token: ScopeIds & { scoped: boolean },
  names: Record<string, string> = {},
): { text: string; empty: boolean } {
  if (!token.scoped) return { text: t("everything"), empty: false };

  const total =
    token.teamIds.length +
    token.projectIds.length +
    token.folderIds.length +
    token.appIds.length;
  if (total === 0) return { text: t("nothingLeft"), empty: true };

  if (total === 1) {
    const only =
      token.teamIds[0] ??
      token.projectIds[0] ??
      token.folderIds[0] ??
      token.appIds[0] ??
      "";
    const named = names[only];
    if (named) return { text: named, empty: false };
  }
  return { text: scopeCounts(t, token), empty: false };
}
