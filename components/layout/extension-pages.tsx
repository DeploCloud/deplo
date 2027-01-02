"use client";

import * as React from "react";
import { LayoutGrid, Puzzle, Settings } from "lucide-react";

import type { ExtensionPages } from "@/lib/data/extensions/pages";
import { withTeam } from "@/lib/team-path";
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
const TeamName = React.createContext("");

/** The extension pages this person may open, for the sidebar and the phone menu. */
export function ExtensionPagesProvider({
  pages = [],
  instancePages = [],
  teamHref = "",
  teamName = "",
  children,
}: {
  // The active team's.
  pages?: ExtensionPages[];
  // Those of the instance area.
  instancePages?: ExtensionPages[];
  // What goes before a team's own address: nothing inside one, null for a person in no team.
  teamHref?: string | null;
  // The team the area's menu leads back to.
  teamName?: string;
  children: React.ReactNode;
}) {
  return (
    <Pages value={pages}>
      <InstancePages value={instancePages}>
        <TeamHref value={teamHref}>
          <TeamName value={teamName}>{children}</TeamName>
        </TeamHref>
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
 * The instance area: its menu, and what leads to it. It opens from Settings; on a Deplo with Origin it is its
 * staff's home, beside the team's menu, and holds the Teams page: that is the same work.
 */
export function useInstanceArea(pathname: string): {
  open: boolean;
  home: ExtensionPages | undefined;
  entries: NavItem[];
  menu: NavSection[];
  settings: NavSection[];
} {
  const extensions = React.useContext(InstancePages);
  const teamHref = React.useContext(TeamHref);
  const teamName = React.useContext(TeamName);
  const home = extensions.find((e) => e.profile);
  const built = React.useMemo(() => {
    // Outside every team an address takes its team here, not from the link.
    const inTeam = (section: NavSection): NavSection => ({
      ...section,
      items: section.items.map((item) =>
        teamHref
          ? {
              ...item,
              href: withTeam(item.href, teamHref.slice(1)),
              outsideTeam: true,
            }
          : item,
      ),
    });
    const teams = SETTINGS_NAV.flatMap((s) => s.items).filter(
      (i) => home && i.href === TEAMS,
    );
    const pages = extensions.flatMap((e) => pageItems(e, true));
    const entries = extensions.map((e) => ({
      ...entry(e, true),
      outsideTeam: true,
    }));
    const toTeam: NavItem[] = [
      {
        label: "overview",
        text: teamName,
        href: "/",
        icon: LayoutGrid,
        tooltip: "overview",
        exact: true,
      },
      {
        label: "settings",
        href: "/settings",
        icon: Settings,
        tooltip: "teamGeneral",
        exact: true,
        submenu: true,
      },
    ];
    return {
      entries: home ? entries : [],
      menu:
        teamHref === null
          ? [{ items: pages }]
          : home
            ? [
                { items: [...pages, ...inTeam({ items: teams }).items] },
                inTeam({ items: toTeam }),
              ]
            : [
                inTeam(
                  backSection("backToSettings", "/settings", "toSettings"),
                ),
                { items: pages },
              ],
      settings: SETTINGS_NAV.map((section) =>
        section.title === "system"
          ? {
              ...section,
              items: [
                ...(home ? [] : entries),
                ...section.items.filter((i) => !teams.includes(i)),
              ],
            }
          : section,
      ),
    };
  }, [extensions, teamHref, teamName, home]);
  return {
    ...built,
    home,
    open: teamHref !== "" || (!!home && pathname === TEAMS),
  };
}
