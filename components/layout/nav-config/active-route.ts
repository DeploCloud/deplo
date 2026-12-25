export function sidebarMenuFor(pathname: string): {
  appSlug: string | null;
  dbId: string | null;
  inAppSettings: boolean;
  inDbSettings: boolean;
  inSettings: boolean;
  menu: "main" | "service" | "service-settings" | "settings" | "extensions";
} {
  const appSlug = pathname.match(/^\/apps\/([^/]+)/)?.[1] ?? null;
  const dbId = pathname.match(/^\/storage\/databases\/([^/]+)/)?.[1] ?? null;
  const inAppSettings =
    appSlug != null && /^\/apps\/[^/]+\/settings(?:\/|$)/.test(pathname);
  const inDbSettings =
    dbId != null &&
    /^\/storage\/databases\/[^/]+\/settings(?:\/|$)/.test(pathname);
  const inSettings = pathname.startsWith("/settings");
  return {
    appSlug,
    dbId,
    inAppSettings,
    inDbSettings,
    inSettings,
    menu:
      appSlug || dbId
        ? inAppSettings || inDbSettings
          ? "service-settings"
          : "service"
        : inSettings
          ? "settings"
          : onSubRoute(pathname, "", "/extensions")
            ? "extensions"
            : "main",
  };
}

export function onSubRoute(
  pathname: string,
  base: string,
  seg: string,
): boolean {
  return pathname === base + seg || pathname.startsWith(base + seg + "/");
}

export const NON_TEAM_SETTINGS_PREFIXES = [
  "/settings/account",
  "/settings/preferences",
  "/settings/agents",
  "/settings/security",
  "/settings/tokens",
  "/settings/users",
  "/settings/teams",
  "/settings/servers",
  "/settings/certificates",
  "/settings/network-logs",
  "/settings/extensions",
  "/settings/platform",
  "/settings/deplo",
];

export function isNonTeamSettings(pathname: string): boolean {
  return NON_TEAM_SETTINGS_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(p + "/"),
  );
}

const SEGMENT_LABELS: Record<string, string> = {
  agents: "aiAgents",
  tokens: "apiTokens",
  deplo: "instance",
  platform: "instance",
};

/** The nav label key a URL segment names: a kebab-case page maps onto its camelCase key. */
export function segmentLabelKey(seg: string): string {
  return (
    SEGMENT_LABELS[seg] ??
    seg.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase())
  );
}
