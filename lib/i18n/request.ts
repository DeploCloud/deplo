import { cookies, headers } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import { IntlErrorCode } from "next-intl";

import { getCurrentUser } from "@/lib/auth/current-user";
import { refreshBrand } from "@/lib/data/branding/store";
import { instanceDefaultLocale } from "@/lib/data/instance-settings/settings-store";
import { cache } from "@/lib/request-cache";
import { messagesFor } from "./catalog";
import {
  DEFAULT_LOCALE,
  LOCALE_COOKIE,
  pickLocale,
  type Locale,
} from "./locales";
import { currentLocale, runWithLocale } from "./request-locale";
import { translateError, type ErrorKey } from "./user-error";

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

// A session REST route answers in the reader's language, like GraphQL; a lookup that fails reads English.
export function withRequestLocale<A extends unknown[], R>(
  handler: (...args: A) => Promise<R>,
): (...args: A) => Promise<R> {
  return async (...args) =>
    runWithLocale(await requestLocale().catch(() => DEFAULT_LOCALE), () =>
      handler(...args),
    );
}

export function errorResponse(key: ErrorKey, status: number): Response {
  return Response.json(
    { error: translateError(currentLocale(), key) },
    { status },
  );
}

export default getRequestConfig(async () => {
  const [locale] = await Promise.all([requestLocale(), refreshBrand()]);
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
