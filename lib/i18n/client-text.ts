import { DEFAULT_LOCALE, publishedLocale, type Locale } from "./locales";
import de from "./messages/de/client-errors.json";
import en from "./messages/en/client-errors.json";
import es from "./messages/es/client-errors.json";
import fr from "./messages/fr/client-errors.json";
import it from "./messages/it/client-errors.json";
import ptBR from "./messages/pt-BR/client-errors.json";

const COPY: Record<Locale, typeof en> = { en, it, es, de, fr, "pt-BR": ptBR };

/** The page's language, for code outside React; English on the server and in tests. */
export function pageLocale(): Locale {
  if (typeof document === "undefined") return DEFAULT_LOCALE;
  return publishedLocale(document.documentElement.lang) ?? DEFAULT_LOCALE;
}

/** A message for client code that has no translator: a fetch helper, an upload. */
export function clientText(
  key: keyof typeof en,
  params: Record<string, string | number> = {},
): string {
  return COPY[pageLocale()][key].replace(/\{(\w+)\}/g, (m, name: string) =>
    name in params ? String(params[name]) : m,
  );
}
