"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { IntlErrorCode, NextIntlClientProvider } from "next-intl";

import type { Locale } from "@/lib/i18n/locales";
import { withBrand, type Tree } from "@/lib/i18n/with-brand";

// Each language is a static file the browser caches: a page or a refresh never carries the messages.
const FILES = {
  en: () => import("./i18n/en"),
  it: () => import("./i18n/it"),
  es: () => import("./i18n/es"),
  de: () => import("./i18n/de"),
  fr: () => import("./i18n/fr"),
  "pt-BR": () => import("./i18n/pt-BR"),
} satisfies Record<Locale, unknown>;

// They draw nothing: next/dynamic adds the language's file to the page's preloads.
const PRELOADS = {
  en: dynamic(() => import("./i18n/en")),
  it: dynamic(() => import("./i18n/it")),
  es: dynamic(() => import("./i18n/es")),
  de: dynamic(() => import("./i18n/de")),
  fr: dynamic(() => import("./i18n/fr")),
  "pt-BR": dynamic(() => import("./i18n/pt-BR")),
} satisfies Record<Locale, unknown>;

const loaded = new Map<string, Promise<Tree>>();

function messagesOf(locale: Locale, brand: string): Promise<Tree> {
  const key = `${locale} ${brand}`;
  let messages = loaded.get(key);
  if (!messages) {
    messages = FILES[locale]().then((m) => withBrand(m.messages, brand));
    messages.catch(() => loaded.delete(key));
    loaded.set(key, messages);
  }
  return messages;
}

function onError(error: { code: string }) {
  if (error.code !== IntlErrorCode.ENVIRONMENT_FALLBACK) console.error(error);
}

// One component for every language: a change of language keeps what the page holds, a half-typed form too.
// A client provider on purpose: no time zone is passed, so the browser keeps formatting in its own.
export function I18nProvider({
  locale,
  brand,
  now,
  children,
}: {
  locale: Locale;
  brand: string;
  now: Date;
  children: React.ReactNode;
}) {
  const Preload = PRELOADS[locale];
  // Kept as first drawn: a refresh must not redraw every text on the page.
  const [pageTime] = React.useState(now);
  return (
    <>
      <Preload />
      <NextIntlClientProvider
        locale={locale}
        now={pageTime}
        messages={React.use(messagesOf(locale, brand))}
        onError={onError}
      >
        {children}
      </NextIntlClientProvider>
    </>
  );
}
