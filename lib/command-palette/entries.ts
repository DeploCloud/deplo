import type { ComponentType } from "react";
import type { createTranslator } from "next-intl";
import {
  Cable,
  Fingerprint,
  Info,
  KeyRound,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";

import {
  appNav,
  appSettingsNav,
  type AppNavFlags,
} from "@/components/layout/nav-config/app-nav";
import {
  databaseNav,
  databaseSettingsNav,
} from "@/components/layout/nav-config/database-nav";
import { NAV } from "@/components/layout/nav-config/main-nav";
import type {
  NavItem,
  NavSection,
} from "@/components/layout/nav-config/nav-item";
import { SETTINGS_NAV } from "@/components/layout/nav-config/settings-nav";
import { CAPABILITY_META } from "@/lib/capabilities";
import type { Messages } from "@/lib/i18n/catalog";
import { foldQuery } from "@/lib/match-query";
import { newAppHref } from "@/lib/overview-links";
import { withTeam } from "@/lib/team-path";
import type { DatabaseType } from "@/lib/types/database";
import type { Capability } from "@/lib/types/identity";

export type EntryOwner =
  | {
      kind: "app";
      name: string;
      slug: string;
      logo: string | null;
    }
  | { kind: "database"; name: string; logo: string | null; type: DatabaseType };

// shell, from useTranslations or getTranslations: nav labels and the palette's own rows.
type PaletteWords = ReturnType<typeof createTranslator<Messages, "shell">>;

export interface Entry {
  id: string;
  label: string;
  hint?: string;
  keywords?: string;
  icon: ComponentType<{ className?: string }>;
  group: string;
  // Listed after the pages when an App's rows are ranked.
  settings?: boolean;
  href: string;
  owner?: EntryOwner;
  ownerSearch?: string[];
  team?: { id: string; name: string; avatarUrl?: string | null };
  requires?: string;
  requiresAny?: string[];
  requiresAdmin?: boolean;
}

function fromSections(
  t: PaletteWords,
  sections: NavSection[],
  group: (section: NavSection) => string,
  idPrefix = "nav",
): Entry[] {
  return sections
    .filter((section) => !section.backLink)
    .flatMap((section) =>
      section.items
        .filter((item) => !item.back && !item.disabledReason)
        .map((item) => toEntry(t, item, group(section), idPrefix)),
    );
}

function byDestination(entries: Entry[]): Entry[] {
  const seen = new Set<string>();
  return entries.filter((entry) => {
    if (seen.has(entry.href)) return false;
    seen.add(entry.href);
    return true;
  });
}

const EXTRA_KEYWORDS: Record<string, string> = {
  "/settings/security": "2fa totp otp mfa webauthn",
  "/settings/account": "avatar picture profile",
  "/settings/preferences": "theme dark light mode appearance",
  "/settings/agents": "mcp server",
  "/settings": "automatic dns cloudflare zone",
  "/settings/notifications": "smtp alert",
  "/settings/registries": "registry ghcr dockerhub image pull",
  "/settings/servers": "cleanup prune disk fleet agent",
  "/settings/certificates": "tls ssl https wildcard pem custom certificate",
  "/settings/network-logs": "abuse access log connection ip lookup",
  "/settings/roles": "permission permissions capability access",
  "/settings/resources": "cpu memory ram disk limit quota plan",
  "/settings/tokens": "apikey bearer cli automation",
  "/settings/platform": "version update upgrade",
  "/deployments": "rollback release build history",
};

const EXTRA_KEYWORDS_BY_TAB: Record<string, string> = {
  "/domains": "ssl tls https certificate dns route",
  "/deployments": "build rollback release history",
  "/console": "shell terminal exec command",
  "/settings/storage": "volume mount disk file",
  "/settings/resources": "cpu memory ram limit quota",
  "/settings/connection": "connection string uri host port password",
};

function keywordsFor(href: string): string | undefined {
  const own = EXTRA_KEYWORDS[href];
  if (own) return own;
  const tab =
    href.match(/^\/apps\/[^/]+(\/.+)$/) ??
    href.match(/^\/storage\/databases\/[^/]+(\/.+)$/);
  return tab ? EXTRA_KEYWORDS_BY_TAB[tab[1]!] : undefined;
}

function toEntry(
  t: PaletteWords,
  item: NavItem,
  group: string,
  idPrefix: string,
): Entry {
  return {
    id: `${idPrefix}:${item.href}`,
    label: t(`nav.label.${item.label}`),
    hint: t(`nav.tip.${item.tooltip}`),
    keywords: keywordsFor(item.href),
    icon: item.icon,
    group,
    href: item.href,
    requires: item.requires,
    requiresAny: item.requiresAny,
    requiresAdmin: item.requiresAdmin,
  };
}

// The palette's own rows; their words are in shell.palette.extras.
const SETTINGS_EXTRAS = [
  {
    id: "setting:password",
    keywords: "password credentials sign in",
    key: "password",
    hint: "accountSecurity",
    icon: KeyRound,
    href: "/settings/security",
  },
  {
    id: "setting:2fa",
    keywords: "2fa totp otp mfa authenticator",
    key: "twoFactor",
    hint: "accountSecurity",
    icon: ShieldCheck,
    href: "/settings/security",
  },
  {
    id: "setting:passkeys",
    keywords: "passkey webauthn fido security key",
    key: "passkeys",
    hint: "accountSecurity",
    icon: Fingerprint,
    href: "/settings/security",
  },
  {
    id: "setting:picture",
    keywords: "avatar photo profile",
    key: "picture",
    hint: "yourAccount",
    icon: SlidersHorizontal,
    href: "/settings/account",
  },
  {
    id: "setting:migrations",
    keywords: "import migrate move another panel",
    key: "migrations",
    hint: "instance",
    icon: Cable,
    href: "/settings/platform?tab=migrations",
    requiresAdmin: true,
  },
  {
    id: "setting:about",
    keywords: "version commit licenses open source third party",
    key: "about",
    hint: "instance",
    icon: Info,
    href: "/settings/platform?view=about",
    requiresAdmin: true,
  },
] as const;

export function staticEntries(t: PaletteWords): Entry[] {
  const settings = t("nav.group.settings");
  return [
    ...fromSections(t, NAV, (s) =>
      s.title ? t(`nav.section.${s.title}`) : t("nav.group.navigation"),
    ),
    ...fromSections(t, SETTINGS_NAV, (s) =>
      s.title
        ? t("nav.group.settingsSection", {
            section: t(`nav.section.${s.title}`),
          })
        : settings,
    ),
    ...SETTINGS_EXTRAS.map(({ key, hint, ...row }) => ({
      ...row,
      label: t(`palette.extras.${key}`, { product: "Deplo" }),
      hint: t(`palette.extras.${hint}`),
      group: settings,
    })),
    {
      id: "page:new-app",
      label: t("palette.extras.newApp"),
      keywords: "create add deploy",
      icon: Plus,
      group: t("nav.group.navigation"),
      href: newAppHref(),
      requires: "create_apps",
    },
  ];
}

export function teamPageEntries(
  teams: {
    id: string;
    name: string;
    slug: string;
    avatarUrl?: string | null;
  }[],
  activeTeamId: string,
  t: PaletteWords,
): Entry[] {
  const team = SETTINGS_NAV.find((s) => s.title === "team");
  if (!team) return [];
  return teams
    .filter((other) => other.id !== activeTeamId)
    .flatMap((other) =>
      fromSections(
        t,
        [team],
        () => t("nav.group.settings"),
        `team:${other.id}`,
      ).map((entry) => ({
        ...entry,
        href: withTeam(entry.href, other.slug),
        hint: other.name,
        team: {
          id: other.id,
          name: other.name,
          avatarUrl: other.avatarUrl ?? null,
        },
      })),
    );
}

export const PALETTE_APP_FLAGS: AppNavFlags = {
  extensions: [],
  pathname: "",
  canManageEnv: true,
  canBackup: true,
  running: false,
  isGithubApp: false,
  previewsEnabled: false,
  cronsEnabled: false,
  consoleEnabled: false,
  storeManaged: false,
};

export const PALETTE_DB_FLAGS = {
  pathname: "",
  consoleAcknowledged: false,
  cronsEnabled: false,
};

const asSettings = (rows: Entry[]): Entry[] =>
  rows.map((row) => ({ ...row, settings: true }));

export function appPageEntries(
  slug: string,
  t: PaletteWords,
  flags: AppNavFlags = PALETTE_APP_FLAGS,
): Entry[] {
  return byDestination([
    ...fromSections(
      t,
      appNav(slug, flags),
      () => t("nav.group.pages"),
      `app:${slug}`,
    ),
    ...asSettings(
      fromSections(
        t,
        appSettingsNav(slug, flags.isGithubApp, [], flags.storeManaged),
        () => t("nav.group.settings"),
        `app:${slug}`,
      ),
    ),
  ]);
}

export function dbPageEntries(
  id: string,
  t: PaletteWords,
  flags: typeof PALETTE_DB_FLAGS = PALETTE_DB_FLAGS,
): Entry[] {
  return byDestination([
    ...fromSections(
      t,
      databaseNav(id, flags),
      () => t("nav.group.pages"),
      `db:${id}`,
    ),
    ...asSettings(
      fromSections(
        t,
        databaseSettingsNav(id),
        () => t("nav.group.settings"),
        `db:${id}`,
      ),
    ),
  ]);
}

interface KnownApp {
  id: string;
  slug: string;
  name: string;
  logo?: string | null;
  features?: {
    pullRequests: boolean;
    cronJobs: boolean;
    console: boolean;
    updates: boolean;
  };
}

interface KnownDatabase {
  id: string;
  name: string;
  type: string;
  logo?: string | null;
}

export function ownedPageEntries(
  apps: KnownApp[],
  databases: KnownDatabase[],
  t: PaletteWords,
): Entry[] {
  const out: Entry[] = [];
  for (const app of apps) {
    const owner: EntryOwner = {
      kind: "app",
      name: app.name,
      slug: app.slug,
      logo: app.logo ?? null,
    };
    const flags: AppNavFlags = {
      ...PALETTE_APP_FLAGS,
      running: true,
      isGithubApp: app.features?.pullRequests ?? false,
      previewsEnabled: app.features?.pullRequests ?? false,
      cronsEnabled: app.features?.cronJobs ?? false,
      consoleEnabled: app.features?.console ?? false,
      storeManaged: app.features?.updates ?? false,
    };
    const ownerSearch = [app.name, app.slug].map(foldQuery).filter(Boolean);
    for (const page of appPageEntries(app.slug, t, flags)) {
      out.push({
        ...page,
        id: `owned:${app.id}:${page.id}`,
        owner,
        ownerSearch,
      });
    }
  }
  for (const db of databases) {
    const owner: EntryOwner = {
      kind: "database",
      name: db.name,
      logo: db.logo ?? null,
      type: db.type as DatabaseType,
    };
    const ownerSearch = [foldQuery(db.name)].filter(Boolean);
    for (const page of dbPageEntries(db.id, t)) {
      out.push({
        ...page,
        id: `owned:${db.id}:${page.id}`,
        owner,
        ownerSearch,
      });
    }
  }
  return out;
}

export function matchOwnedPages(
  entries: Entry[],
  query: string,
  limit = 6,
): Entry[] {
  const words = queryTerms(query);
  if (words.length === 0) return [];

  const ownerWords = new Set<string>();
  for (const entry of entries) {
    if (!entry.ownerSearch) continue;
    for (const word of words) {
      if (entry.ownerSearch.some((piece) => piece.includes(word))) {
        ownerWords.add(word);
      }
    }
  }

  const out: Entry[] = [];
  for (const entry of entries) {
    if (!entry.owner) continue;
    const owner = entry.ownerSearch ?? [];
    const { pieces, exact } = searchable(entry);
    let namesPage = false;
    let covered = true;
    for (const word of words) {
      const hitOwner = owner.some((piece) => piece.includes(word));
      const hitPage =
        exact.has(word) ||
        (!ownerWords.has(word) && pieces.some((p) => p.includes(word)));
      if (!hitOwner && !hitPage) {
        covered = false;
        break;
      }
      namesPage ||= hitPage;
    }
    if (covered && namesPage) out.push(entry);
  }
  return out
    .sort((a, b) => Number(a.settings ?? false) - Number(b.settings ?? false))
    .slice(0, limit);
}

export function countOwnedPages(entries: Entry[], query: string): number {
  return matchOwnedPages(entries, query, Number.POSITIVE_INFINITY).length;
}

function queryTerms(query: string): string[] {
  return query.trim().split(/\s+/).map(foldQuery).filter(Boolean);
}

function capabilityText(entry: Entry): string {
  const caps = [entry.requires, ...(entry.requiresAny ?? [])];
  let out = "";
  for (const cap of caps) {
    const meta = cap ? CAPABILITY_META[cap as Capability] : undefined;
    if (meta) out += ` ${meta.label} ${meta.keywords ?? ""}`;
  }
  return out;
}

interface Searchable {
  pieces: string[];
  exact: ReadonlySet<string>;
}

const folded = new WeakMap<Entry, Searchable>();

function searchable(entry: Entry): Searchable {
  const hit = folded.get(entry);
  if (hit) return hit;
  const pieces = (
    `${entry.label} ${entry.hint ?? ""} ${entry.keywords ?? ""} ${entry.group}` +
    capabilityText(entry)
  )
    .split(/\s+/)
    .map(foldQuery)
    .filter(Boolean);
  const made = { pieces, exact: new Set(pieces) };
  folded.set(entry, made);
  return made;
}

const searchPieces = (entry: Entry): string[] => searchable(entry).pieces;

const covers = (pieces: string[], terms: string[]): boolean =>
  terms.every((term) => pieces.some((piece) => piece.includes(term)));

function rankTerm(entry: Entry, term: string): number {
  const label = foldQuery(entry.label);
  if (label.startsWith(term)) return 3;
  if (entry.label.split(/\s+/).some((w) => foldQuery(w).startsWith(term)))
    return 2;
  if (label.includes(term)) return 1;
  return 0;
}

/** Whether the query names the entry itself, not just one of its keywords. */
export function isNamedBy(entry: Entry, query: string): boolean {
  const [term] = queryTerms(query);
  return !term || rankTerm(entry, term) > 0;
}

export function matchEntries(entries: Entry[], query: string): Entry[] {
  const terms = queryTerms(query);
  if (terms.length === 0) return entries;
  const scored: [Entry, number][] = [];
  for (const entry of entries) {
    if (!covers(searchPieces(entry), terms)) continue;
    scored.push([entry, rankTerm(entry, terms[0]!)]);
  }
  return scored.sort((a, b) => b[1] - a[1]).map(([entry]) => entry);
}
