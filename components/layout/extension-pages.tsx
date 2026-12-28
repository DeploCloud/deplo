"use client";

import * as React from "react";
import { Puzzle } from "lucide-react";

import type { ExtensionPages } from "@/lib/data/extension-pages";
import {
  backSection,
  type NavItem,
  type NavSection,
} from "./nav-config/nav-item";
import { onSubRoute } from "./nav-config/active-route";
import { SETTINGS_NAV } from "./nav-config/settings-nav";

const Pages = React.createContext<ExtensionPages[]>([]);
const InstancePages = React.createContext<ExtensionPages[]>([]);
const TeamHref = React.createContext<string | null>("");

/** The extension pages this person may open, for the sidebar and the phone menu. */
export function ExtensionPagesProvider({
  pages = [],
  instancePages = [],
  teamHref = "",
  children,
}: {
  // The active team's.
  pages?: ExtensionPages[];
  // Those of the instance area: they live in Settings.
  instancePages?: ExtensionPages[];
  // What goes before a team's own address: nothing inside one, null for a person in no team.
  teamHref?: string | null;
  children: React.ReactNode;
}) {
  return (
    <Pages value={pages}>
      <InstancePages value={instancePages}>
        <TeamHref value={teamHref}>{children}</TeamHref>
      </InstancePages>
    </Pages>
  );
}

// Drawn in the text colour like every other icon, whatever colour the package's file has.
export function ExtensionIcon({
  url,
  className,
}: {
  url: string | null;
  className?: string;
}) {
  if (!url) return <Puzzle aria-hidden className={className} />;
  const mask = `url("${url}") center / contain no-repeat`;
  return (
    <span
      aria-hidden
      className={className}
      style={{ background: "currentColor", mask, WebkitMask: mask }}
    />
  );
}

// One component per picture: a new one at every render would draw the icon again.
const icons = new Map<string, NavItem["icon"]>();
export function iconFor(url: string | null): NavItem["icon"] {
  if (!url) return Puzzle;
  let icon = icons.get(url);
  if (!icon) {
    icon = function NavExtensionIcon({ className }: { className?: string }) {
      return <ExtensionIcon url={url} className={className} />;
    };
    icons.set(url, icon);
  }
  return icon;
}

const pageItems = ({ pages }: ExtensionPages, outsideTeam = false): NavItem[] =>
  pages.map((p) => ({
    label: "extensions",
    text: p.title,
    href: p.href,
    icon: iconFor(p.iconUrl),
    tooltip: "extensionSettings",
    exact: true,
    outsideTeam,
  }));

/** The one entry an extension has in a menu: it opens its first page, and a menu of its own when it has more. */
const entry = (e: ExtensionPages, submenu: boolean): NavItem => ({
  label: "extensions",
  text: submenu ? e.name : e.pages[0].title,
  href: e.pages[0].href,
  icon: iconFor(submenu ? e.iconUrl : e.pages[0].iconUrl),
  tooltip: "extensionSettings",
  submenu,
});

/** An entry per extension with pages in the team, and the pages of the one `pathname` is in when it has several. */
export function useExtensionNav(pathname: string): {
  entries: NavItem[];
  open: NavItem[] | null;
} {
  const extensions = React.useContext(Pages);
  const at = extensions.find(
    (e) => e.pages.length > 1 && onSubRoute(pathname, "/extensions/", e.slug),
  );
  const entries = React.useMemo(
    () => extensions.map((e) => entry(e, e.pages.length > 1)),
    [extensions],
  );
  const open = React.useMemo(() => (at ? pageItems(at) : null), [at]);
  return { entries, open };
}

/** The name of the extension whose page is open. */
export function useExtensionName(pathname: string): string | undefined {
  return React.useContext(Pages).find((e) =>
    onSubRoute(pathname, "/extensions/", e.slug),
  )?.name;
}

/** The extensions whose pages this person may open in the team. */
export const useExtensionPages = () => React.useContext(Pages);

const TEAMS = "/settings/teams";

/**
 * The instance area: its menu, and the Settings that lead to it. The profile's extension takes the Teams
 * page of a hosting Deplo in with its own pages: they are the same work.
 */
export function useInstanceArea(pathname: string): {
  open: boolean;
  menu: NavSection[];
  settings: NavSection[];
} {
  const extensions = React.useContext(InstancePages);
  const teamHref = React.useContext(TeamHref);
  const takesTeams = extensions.some((e) => e.profile);
  const built = React.useMemo(() => {
    // Outside every team an address takes its team here, not from the link.
    const inTeam = (section: NavSection): NavSection => ({
      ...section,
      items: section.items.map((item) =>
        teamHref
          ? { ...item, href: teamHref + item.href, outsideTeam: true }
          : item,
      ),
    });
    const teams = SETTINGS_NAV.flatMap((s) => s.items).filter(
      (i) => takesTeams && i.href === TEAMS,
    );
    const pages = extensions.flatMap((e) => pageItems(e, true));
    return {
      menu:
        teamHref === null
          ? [{ items: pages }]
          : [
              inTeam(backSection("backToSettings", "/settings", "toSettings")),
              { items: [...pages, ...inTeam({ items: teams }).items] },
            ],
      settings: SETTINGS_NAV.map((section) =>
        section.title === "system"
          ? {
              ...section,
              items: [
                ...extensions.map((e) => ({
                  ...entry(e, true),
                  outsideTeam: true,
                })),
                ...section.items.filter((i) => !teams.includes(i)),
              ],
            }
          : section,
      ),
    };
  }, [extensions, teamHref, takesTeams]);
  return {
    ...built,
    open: teamHref !== "" || (takesTeams && pathname === TEAMS),
  };
}
