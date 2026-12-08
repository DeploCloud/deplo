import { cookies, headers } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import { IntlErrorCode } from "next-intl";

import { getCurrentUser } from "@/lib/auth/current-user";
import { instanceDefaultLocale } from "@/lib/data/instance-settings/settings-store";
import { cache } from "@/lib/request-cache";
import { messagesFor } from "./catalog";
import { LOCALE_COOKIE, pickLocale, type Locale } from "./locales";

// What "Automatic" means for this request: the cookie, the browser, the instance.
export const automaticLocale = cache(async (): Promise<Locale> => {
  const [jar, head, instanceDefault] = await Promise.all([
    cookies(),
    headers(),
    instanceDefaultLocale().catch(() => null),
  ]);
  return pickLocale({
    cookie: jar.get(LOCALE_COOKIE)?.value,
    acceptLanguage: head.get("accept-language"),
    instanceDefault,
  });
});

// https://next-intl.dev/docs/usage/configuration#i18n-request
export const requestLocale = cache(async (): Promise<Locale> => {
  const user = await getCurrentUser().catch(() => null);
  return user?.locale ?? automaticLocale();
});

export default getRequestConfig(async () => {
  const locale = await requestLocale();
  return {
    locale,
    messages: messagesFor(locale),
    // No time zone on purpose: dates keep the zone they had before the panel spoke six languages.
    onError(error) {
      if (error.code === IntlErrorCode.ENVIRONMENT_FALLBACK) return;
      console.error(error);
    },
  };
});
