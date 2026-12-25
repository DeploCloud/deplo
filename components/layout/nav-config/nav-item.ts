import { ArrowLeft } from "lucide-react";
import type { ComponentType } from "react";

import type { Messages } from "@/lib/i18n/catalog";
import type { DatabaseType } from "@/lib/types/database";

// Keys into shell.nav: the sidebar, the phone menus and the palette translate them.
type Words = Messages["shell"]["nav"];
export type NavLabel = keyof Words["label"];
export type NavTip = keyof Words["tip"];
export type NavSectionTitle = keyof Words["section"];

export interface NavItem {
  label: NavLabel;
  // A name the panel does not translate, such as an extension page's title: it replaces label and tip.
  text?: string;
  href: string;
  icon: ComponentType<{ className?: string }>;
  tooltip: NavTip;
  exact?: boolean;
  mark?:
    | { kind: "app"; logo: string | null }
    | { kind: "database"; logo: string | null; type: DatabaseType };
  back?: boolean;
  // A page of the instance area: its address never takes the team.
  outsideTeam?: boolean;
  // Opens a sidebar of its own, so it carries a chevron.
  submenu?: boolean;
  requires?: string;
  requiresAny?: string[];
  requiresAdmin?: boolean;
  disabledReason?: keyof Words["disabled"];
}

export function canSee(
  item: Pick<NavItem, "requires" | "requiresAny" | "requiresAdmin">,
  caps: ReadonlySet<string>,
  isAdmin: boolean,
): boolean {
  return (
    (!item.requires || caps.has(item.requires)) &&
    (!item.requiresAny || item.requiresAny.some((c) => caps.has(c))) &&
    (!item.requiresAdmin || isAdmin)
  );
}

export interface NavSection {
  /** Names the group in the command palette; the sidebar draws a line instead. */
  title?: NavSectionTitle;
  items: NavItem[];
  iconless?: boolean;
  /** A lone "Back to …" link: the section after it needs no divider. */
  backLink?: boolean;
}

export function backSection(
  label: NavLabel,
  href: string,
  tooltip: NavTip,
  back = false,
): NavSection {
  return {
    backLink: true,
    items: [
      {
        label,
        href,
        icon: ArrowLeft,
        tooltip,
        exact: true,
        ...(back ? { back: true } : {}),
      },
    ],
  };
}

export function itemIf(condition: boolean, item: NavItem): NavItem[] {
  return condition ? [item] : [];
}
