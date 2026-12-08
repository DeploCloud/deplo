"use client";

import {
  IntlErrorCode,
  NextIntlClientProvider,
  type AbstractIntlMessages,
} from "next-intl";

import type { Locale } from "@/lib/i18n/locales";

// A client provider on purpose: no time zone is passed, so the browser keeps formatting in its own.
export function I18nProvider({
  locale,
  messages,
  children,
}: {
  locale: Locale;
  messages: AbstractIntlMessages;
  children: React.ReactNode;
}) {
  return (
    <NextIntlClientProvider
      locale={locale}
      messages={messages}
      onError={(error) => {
        if (error.code !== IntlErrorCode.ENVIRONMENT_FALLBACK)
          console.error(error);
      }}
    >
      {children}
    </NextIntlClientProvider>
  );
}
