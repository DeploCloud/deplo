import { DEFAULT_LOCALE, type Locale } from "./locales";

// The languages the manual is translated into; a link in any other one opens the English page.
export const DOCS_LOCALES: readonly Locale[] = [
  "it",
  "es",
  "de",
  "fr",
  "pt-BR",
];

/** The manual's path segment for `locale`, or null where the link stays English. */
export function docsLocale(locale: Locale): string | null {
  return locale !== DEFAULT_LOCALE && DOCS_LOCALES.includes(locale)
    ? locale.toLowerCase()
    : null;
}
