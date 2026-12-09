import type { ReactNode } from "react";
import { NextIntlClientProvider } from "next-intl";

import { messagesFor } from "./catalog";
import type { Locale } from "./locales";

// Wraps a component a render test draws, so its useTranslations finds the messages.
export function withIntl(node: ReactNode, locale: Locale = "en") {
  return (
    <NextIntlClientProvider
      locale={locale}
      messages={messagesFor(locale)}
      timeZone="UTC"
    >
      {node}
    </NextIntlClientProvider>
  );
}
