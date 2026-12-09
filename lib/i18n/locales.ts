// Shared by server and client: nothing here may import server code.
// ADR-0054 (DeploCloud/internal): the panel's six languages.
export const LOCALES = ["en", "it", "es", "de", "fr", "pt-BR"] as const;
export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "en";
export const LOCALE_COOKIE = "deplo_locale";
// ponytail: the product's own name until white-label (DEP-297) gives each instance one.
export const BRAND = "Deplo";

// Each language names itself: someone lost in the wrong one still finds their own.
export const LOCALE_NAMES: Record<Locale, string> = {
  en: "English",
  it: "Italiano",
  es: "Español",
  de: "Deutsch",
  fr: "Français",
  "pt-BR": "Português (Brasil)",
};

export function isLocale(value: unknown): value is Locale {
  return LOCALES.includes(value as Locale);
}

export function asLocale(value: unknown): Locale | null {
  return isLocale(value) ? value : null;
}

// The first language the browser asks for that the panel speaks; a region falls back to its language.
export function negotiateLocale(
  acceptLanguage: string | null | undefined,
  available: readonly Locale[] = LOCALES,
): Locale | null {
  if (!acceptLanguage) return null;
  const wanted = acceptLanguage
    .split(",")
    .map((part) => {
      const [tag, ...params] = part.trim().split(";");
      const q = params.find((p) => p.trim().startsWith("q="));
      return {
        tag: tag.trim().toLowerCase(),
        q: q ? Number(q.split("=")[1]) : 1,
      };
    })
    .filter((w) => w.tag && w.q > 0)
    .sort((a, b) => b.q - a.q);
  for (const { tag } of wanted) {
    const exact = available.find((l) => l.toLowerCase() === tag);
    if (exact) return exact;
    const lang = tag.split("-")[0];
    const near = available.find((l) => l.split("-")[0].toLowerCase() === lang);
    if (near) return near;
  }
  return null;
}

// The person's choice, then the cookie a signed-out page set, then the browser, then the instance.
export function pickLocale(input: {
  user?: string | null;
  cookie?: string | null;
  acceptLanguage?: string | null;
  instanceDefault?: string | null;
}): Locale {
  return (
    asLocale(input.user) ??
    asLocale(input.cookie) ??
    negotiateLocale(input.acceptLanguage) ??
    asLocale(input.instanceDefault) ??
    DEFAULT_LOCALE
  );
}
