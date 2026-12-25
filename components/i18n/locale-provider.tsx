"use client";

import * as React from "react";
import { IntlErrorCode, NextIntlClientProvider } from "next-intl";

import type { Locale } from "@/lib/i18n/locales";
import { withBrand, type Tree } from "@/lib/i18n/with-brand";

function onError(error: { code: string }) {
  if (error.code !== IntlErrorCode.ENVIRONMENT_FALLBACK) console.error(error);
}

// A client provider on purpose: no time zone is passed, so the browser keeps formatting in its own.
export function localeProvider(locale: Locale, messages: Tree) {
  let filled: { brand: string; messages: Tree } | undefined;
  return function LocaleProvider({
    brand,
    children,
  }: {
    brand: string;
    children: React.ReactNode;
  }) {
    if (filled?.brand !== brand)
      filled = { brand, messages: withBrand(messages, brand) };
    return (
      <NextIntlClientProvider
        locale={locale}
        messages={filled.messages}
        onError={onError}
      >
        {children}
      </NextIntlClientProvider>
    );
  };
}
