"use client";

import * as React from "react";
import dynamic from "next/dynamic";

import type { Locale } from "@/lib/i18n/locales";

// Each language is a static file the browser caches: a page or a refresh never carries the messages.
const PROVIDERS = {
  en: dynamic(() => import("./i18n/en")),
  it: dynamic(() => import("./i18n/it")),
  es: dynamic(() => import("./i18n/es")),
  de: dynamic(() => import("./i18n/de")),
  fr: dynamic(() => import("./i18n/fr")),
  "pt-BR": dynamic(() => import("./i18n/pt-BR")),
} satisfies Record<Locale, unknown>;

export function I18nProvider({
  locale,
  ...rest
}: {
  locale: Locale;
  brand: string;
  children: React.ReactNode;
}) {
  const Provider = PROVIDERS[locale];
  return <Provider {...rest} />;
}
