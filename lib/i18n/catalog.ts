import "server-only";

import de from "./messages/de";
import en from "./messages/en";
import es from "./messages/es";
import fr from "./messages/fr";
import it from "./messages/it";
import ptBR from "./messages/pt-BR";
import { brandName } from "../branding/current";
import type { Locale } from "./locales";
import { withBrand, type Tree } from "./with-brand";

export type Messages = typeof en;

// Every useTranslations / getTranslations key is checked against the English files.
declare module "next-intl" {
  interface AppConfig {
    Locale: Locale;
    Messages: Messages;
  }
}

export const RAW: Record<Locale, Tree> = { en, it, es, de, fr, "pt-BR": ptBR };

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
    messages = withBrand(RAW.en, brand, RAW[locale]) as Messages;
    filled.set(locale, messages);
  }
  return messages;
}
