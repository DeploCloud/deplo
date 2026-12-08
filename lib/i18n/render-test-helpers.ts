import { createElement, type ReactNode } from "react";
import { NextIntlClientProvider } from "next-intl";

import { messagesFor } from "./catalog";
import type { Locale } from "./locales";

// Wraps a component a render test draws, so its useTranslations finds the messages.
export function withIntl(node: ReactNode, locale: Locale = "en") {
  return createElement(NextIntlClientProvider, {
    locale,
    messages: messagesFor(locale),
    timeZone: "UTC",
    children: node,
  });
}
