"use client";

import { Globe } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/components/ui/select";
import {
  LOCALE_COOKIE,
  LOCALE_NAMES,
  PUBLISHED,
  type Locale,
} from "@/lib/i18n/locales";

// Before sign-in the choice lives in a cookie; a signed-in person keeps theirs in Preferences.
export function LocaleSwitcher() {
  const t = useTranslations("common.language");
  const locale = useLocale();
  const router = useRouter();
  if (PUBLISHED.length < 2) return null;
  return (
    <Select
      value={locale}
      onValueChange={(next: Locale) => {
        document.cookie = `${LOCALE_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
        router.refresh();
      }}
    >
      <SelectTrigger
        aria-label={t("label")}
        className="h-7 w-auto gap-1.5 bg-transparent px-2 text-xs text-muted-foreground hover:text-foreground max-md:h-7 max-md:text-xs"
      >
        <Globe className="size-3.5" />
        {LOCALE_NAMES[locale]}
      </SelectTrigger>
      <SelectContent align="center">
        {PUBLISHED.map((l) => (
          <SelectItem key={l} value={l} lang={l}>
            {LOCALE_NAMES[l]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
