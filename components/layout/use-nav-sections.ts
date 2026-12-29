"use client";

import { useFlatPathname } from "@/lib/nav";
import {
  type AppNavExtension,
  type AppNavState,
  useAppNav,
} from "@/components/apps/app-nav-store";
import { useDbNav } from "@/components/storage/db-nav-store";
import { useConsoleAck } from "@/components/apps/console-ack";
import { sidebarMenuFor } from "./nav-config/active-route";
import { appNav, appSettingsNav } from "./nav-config/app-nav";
import { databaseNav, databaseSettingsNav } from "./nav-config/database-nav";
import { NAV } from "./nav-config/main-nav";
import {
  backSection,
  canSee,
  type NavItem,
  type NavSection,
} from "./nav-config/nav-item";
import { iconFor, useExtensionNav, useInstanceArea } from "./extension-pages";

const extensionItems = (entries: AppNavExtension[]): NavItem[] =>
  entries.map(({ title, href, iconUrl }) => ({
    label: "extensions",
    text: title,
    href,
    icon: iconFor(iconUrl),
    tooltip: "extensionSettings",
  }));

// The menu for where you are (main, an App, a database, settings), filtered to what you may open.
// `app` is what the App's own page already knows, for the render before the store has it.
export function useNavSections(
  capabilities: string[],
  isAdmin: boolean,
  app?: AppNavState,
) {
  const pathname = useFlatPathname();
  const caps = new Set(capabilities);
  const stored = useAppNav();
  const service = app && stored?.slug !== app.slug ? app : stored;
  const dbNav = useDbNav();
  const consoleAcknowledged = useConsoleAck() === true;
  const extensions = useExtensionNav(pathname);
  const instance = useInstanceArea(pathname);

  const { appSlug, dbId, inAppSettings, inDbSettings, inSettings, ...here } =
    sidebarMenuFor(pathname);
  const menu = instance.open
    ? instance.home
      ? ("home" as const)
      : ("instance" as const)
    : extensions.open
      ? ("extension" as const)
      : here.menu;

  const appCaps =
    appSlug && service?.slug === appSlug ? new Set(service.capabilities) : caps;

  let sections: NavSection[];
  if (dbId && inDbSettings) {
    sections = databaseSettingsNav(dbId);
  } else if (dbId) {
    const matches = dbNav?.id === dbId;
    sections = databaseNav(dbId, {
      pathname,
      consoleAcknowledged,
      cronsEnabled: matches ? dbNav!.cronsEnabled : false,
      logo: matches ? dbNav!.logo : undefined,
      type: matches ? dbNav!.type : undefined,
    });
  } else if (appSlug && inAppSettings) {
    sections = appSettingsNav(
      appSlug,
      service?.slug === appSlug ? service.isGithubApp : true,
      service?.slug === appSlug
        ? extensionItems(service.settingsExtensions)
        : [],
      service?.slug === appSlug && service.storeManaged,
    );
  } else if (appSlug) {
    const matches = service?.slug === appSlug;
    sections = appNav(appSlug, {
      pathname,
      canManageEnv: appCaps.has("manage_env"),
      canBackup: appCaps.has("manage_backups"),
      running: matches ? service!.running : false,
      isGithubApp: matches ? service!.isGithubApp : false,
      previewsEnabled: matches ? service!.previewsEnabled : false,
      cronsEnabled: matches ? service!.cronsEnabled : false,
      logo: matches ? service!.logo : undefined,
      consoleEnabled: matches ? service!.consoleEnabled : false,
      storeManaged: matches ? service!.storeManaged : false,
      extensions: matches ? extensionItems(service!.extensions) : [],
    });
  } else if (instance.open) {
    sections = instance.menu;
  } else if (inSettings) {
    sections = instance.settings;
  } else if (extensions.open) {
    sections = [
      backSection("backToOverview", "/", "toOverview", true),
      { items: extensions.open },
    ];
  } else {
    sections = [
      { items: instance.entries },
      ...NAV,
      { items: extensions.entries },
    ];
  }

  const rendered = sections
    .map((section) => ({
      ...section,
      items: section.items.filter((item) =>
        canSee(item, appSlug ? appCaps : caps, isAdmin),
      ),
    }))
    .filter((section) => section.items.length > 0);

  return { pathname, menu, appSlug, sections: rendered };
}
