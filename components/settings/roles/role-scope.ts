import { useTranslations } from "next-intl";
import { type ScopeSelection } from "@/components/settings/tokens/scope-picker/selection";
import { type Formats } from "@/lib/i18n/format";

export function toSelection(
  scope: {
    projectIds: string[];
    environmentIds: string[];
    folderIds: string[];
    appIds: string[];
  } | null,
): ScopeSelection {
  return {
    teamIds: [],
    projectIds: scope?.projectIds ?? [],
    environmentIds: scope?.environmentIds ?? [],
    folderIds: scope?.folderIds ?? [],
    appIds: scope?.appIds ?? [],
  };
}

export function scopeInput(scope: ScopeSelection) {
  return {
    projectIds: scope.projectIds,
    environmentIds: scope.environmentIds ?? [],
    folderIds: scope.folderIds,
    appIds: scope.appIds,
  };
}

export function describeScope(
  scope: ScopeSelection,
  t: ReturnType<typeof useTranslations<"members">>,
  f: Formats,
): string {
  const counts = [
    ["projects", scope.projectIds.length],
    ["environments", scope.environmentIds?.length ?? 0],
    ["folders", scope.folderIds.length],
    ["apps", scope.appIds.length],
  ] as const;
  const parts = counts
    .filter(([, n]) => n > 0)
    .map(([kind, n]) => t(`roles.editor.scope.${kind}`, { count: n }));
  return parts.length ? f.list(parts) : t("roles.editor.scope.nothing");
}
