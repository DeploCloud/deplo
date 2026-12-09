import "server-only";

import de from "./messages/de";
import en from "./messages/en";
import es from "./messages/es";
import fr from "./messages/fr";
import it from "./messages/it";
import ptBR from "./messages/pt-BR";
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

// ponytail: the product's own name until white-label (DEP-297) gives each instance one.
const BRAND = "Deplo";

function fill(base: Tree, over: Tree | undefined): Tree {
  const out: Tree = {};
  for (const [key, value] of Object.entries(base)) {
    const mine = over?.[key];
    out[key] =
      typeof value === "string"
        ? (typeof mine === "string" ? mine : value).replaceAll("{brand}", BRAND)
        : fill(value, typeof mine === "object" ? mine : undefined);
  }
  return out;
}

const filled = new Map<Locale, Messages>();

// English fills every key a language does not have yet, so a gap shows English, never a key.
export function messagesFor(locale: Locale): Messages {
  let messages = filled.get(locale);
  if (!messages) {
    messages = fill(RAW.en, RAW[locale]) as Messages;
    filled.set(locale, messages);
  }
  return messages;
}

export function clientMessages(locale: Locale): Partial<Messages> {
  const all = messagesFor(locale);
  return Object.fromEntries(CLIENT_AREAS.map((a) => [a, all[a]]));
}
