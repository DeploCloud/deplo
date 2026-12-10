import "server-only";

import de from "./messages/de";
import en from "./messages/en";
import es from "./messages/es";
import fr from "./messages/fr";
import it from "./messages/it";
import ptBR from "./messages/pt-BR";
import { brandName } from "../branding/current";
import type { Locale } from "./locales";

export type Messages = typeof en;
export type Area = keyof Messages;

// Every useTranslations / getTranslations key is checked against the English files.
declare module "next-intl" {
  interface AppConfig {
    Locale: Locale;
    Messages: Messages;
  }
}

type Tree = { [key: string]: string | Tree };

export const RAW: Record<Locale, Tree> = { en, it, es, de, fr, "pt-BR": ptBR };

// Areas a client component reads; the rest never leaves the server. tests guard the list.
// ponytail: one list for the whole panel, a per-route pick if the payload grows.
export const CLIENT_AREAS = [
  "account",
  "app",
  "appSettings",
  "art",
  "auth",
  "backups",
  "common",
  "crons",
  "databases",
  "deployments",
  "domains",
  "env",
  "integrations",
  "mcp",
  "members",
  "migrations",
  "monitoring",
  "move",
  "newApp",
  "oauth",
  "overview",
  "permissions",
  "platform",
  "security",
  "securityUpdates",
  "servers",
  "settings",
  "shared",
  "shell",
  "takeover",
  "teams",
  "tokens",
] as const satisfies readonly Area[];

function fill(base: Tree, over: Tree | undefined, brand: string): Tree {
  const out: Tree = {};
  for (const [key, value] of Object.entries(base)) {
    const mine = over?.[key];
    out[key] =
      typeof value === "string"
        ? (typeof mine === "string" ? mine : value).replaceAll("{brand}", brand)
        : fill(value, typeof mine === "object" ? mine : undefined, brand);
  }
  return out;
}

// Filled for one brand at a time: a new name (DEP-303) empties it.
const filled = new Map<Locale, Messages>();
let filledFor = "";

// English fills every key a language does not have yet, so a gap shows English, never a key.
export function messagesFor(locale: Locale): Messages {
  const brand = brandName();
  if (brand !== filledFor) {
    filled.clear();
    filledFor = brand;
  }
  let messages = filled.get(locale);
  if (!messages) {
    messages = fill(RAW.en, RAW[locale], brand) as Messages;
    filled.set(locale, messages);
  }
  return messages;
}

export function clientMessages(locale: Locale): Partial<Messages> {
  const all = messagesFor(locale);
  return Object.fromEntries(CLIENT_AREAS.map((a) => [a, all[a]]));
}

/** Every client string that names the brand, unfilled: the branding editor writes them with its draft. */
export function brandedStrings(locale: Locale): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (base: Tree, over: Tree | undefined, path: string) => {
    for (const [key, value] of Object.entries(base)) {
      const mine = over?.[key];
      const at = `${path}.${key}`;
      if (typeof value !== "string")
        walk(value, typeof mine === "object" ? mine : undefined, at);
      else if ((typeof mine === "string" ? mine : value).includes("{brand}"))
        out[at] = typeof mine === "string" ? mine : value;
    }
  };
  for (const a of CLIENT_AREAS)
    walk(RAW.en[a] as Tree, RAW[locale][a] as Tree | undefined, a);
  return out;
}

/** One message as written, `{brand}` still in it: the language's own, else English. */
export function rawMessage(locale: Locale, path: string): string {
  const pick = (tree: Tree | undefined) => {
    let node: string | Tree | undefined = tree;
    for (const k of path.split("."))
      node = typeof node === "object" ? node[k] : undefined;
    return typeof node === "string" ? node : undefined;
  };
  return pick(RAW[locale]) ?? pick(RAW.en) ?? path;
}
