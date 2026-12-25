"use client";

import * as React from "react";
import { Puzzle } from "lucide-react";

import type { ExtensionPages } from "@/lib/data/extension-pages";
import type { NavItem, NavSection } from "./nav-config/nav-item";

const Pages = React.createContext<ExtensionPages[]>([]);
const InstancePages = React.createContext<ExtensionPages[]>([]);
const BackHref = React.createContext<string | null>("/");

/** The extension pages this person may open, for the sidebar and the phone menu. */
export function ExtensionPagesProvider({
  pages,
  instancePages = [],
  backHref = "/",
  children,
}: {
  // The menu of the extensions: the active team's pages, or the instance area's while in it.
  pages: ExtensionPages[];
  // The instance area's, each an entry above the team's own menu.
  instancePages?: ExtensionPages[];
  // Where that menu's way back leads; null for a person in no team.
  backHref?: string | null;
  children: React.ReactNode;
}) {
  return (
    <Pages value={pages}>
      <InstancePages value={instancePages}>
        <BackHref value={backHref}>{children}</BackHref>
      </InstancePages>
    </Pages>
  );
}

export const useExtensionsBackHref = () => React.useContext(BackHref);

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

/** One nav item per extension page, built once per list. */
export function useExtensionNav(): NavItem[] {
  const pages = React.useContext(Pages);
  return React.useMemo(
    () =>
      pages.flatMap((e) => {
        const icon = iconFor(e.iconUrl);
        return e.pages.map((p): NavItem => ({
          label: "extensions",
          text: p.title,
          href: p.href,
          icon,
          tooltip: "extensions",
          exact: true,
        }));
      }),
    [pages],
  );
}

/** One nav item per extension with pages in the instance area, landing on its first. */
export function useInstanceNav(): NavItem[] {
  const extensions = React.useContext(InstancePages);
  return React.useMemo(
    () =>
      extensions.map((e): NavItem => ({
        label: "extensions",
        text: e.name,
        href: e.pages[0].href,
        icon: iconFor(e.iconUrl),
        tooltip: "extensions",
        submenu: true,
        outsideTeam: true,
      })),
    [extensions],
  );
}

export const extensionSection = (items: NavItem[]): NavSection[] =>
  items.length ? [{ items: [EXTENSIONS_ITEM] }] : [];
