"use client";

import * as React from "react";
import { Puzzle } from "lucide-react";

import type { ExtensionPages } from "@/lib/data/extension-pages";
import {
  backSection,
  type NavItem,
  type NavSection,
} from "./nav-config/nav-item";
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

function iconFor(url: string | null): NavItem["icon"] {
  if (!url) return Puzzle;
  function NavExtensionIcon({ className }: { className?: string }) {
    return <ExtensionIcon url={url} className={className} />;
  }
  return NavExtensionIcon;
}

export const EXTENSIONS_ITEM: NavItem = {
  label: "extensions",
  href: "/extensions",
  icon: Puzzle,
  tooltip: "extensions",
  submenu: true,
};

const pageItems = (extensions: ExtensionPages[], outsideTeam = false) =>
  extensions.flatMap((e) =>
    e.pages.map((p): NavItem => ({
      label: "extensions",
      text: p.title,
      href: p.href,
      icon: iconFor(p.iconUrl),
      tooltip: "extensions",
      exact: true,
      outsideTeam,
    })),
  );

/** One nav item per extension page of the team, built once per list. */
export function useExtensionNav(): NavItem[] {
  const pages = React.useContext(Pages);
  return React.useMemo(() => pageItems(pages), [pages]);
}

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
    const pages = pageItems(extensions, true);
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
                ...extensions.map((e): NavItem => ({
                  label: "extensions",
                  text: e.name,
                  href: e.pages[0].href,
                  icon: iconFor(e.iconUrl),
                  tooltip: "extensions",
                  submenu: true,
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

export const extensionSection = (items: NavItem[]): NavSection[] =>
  items.length ? [{ items: [EXTENSIONS_ITEM] }] : [];
