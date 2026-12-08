"use client";

import { Languages } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SettingItem } from "@/components/settings/deplo-settings-panel/setting-item";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";
import { gqlAction } from "@/lib/graphql-client";
import { LOCALE_NAMES, PUBLISHED, type Locale } from "@/lib/i18n/locales";

const AUTO = "auto";

// GraphQL enum values cannot hold a hyphen.
const enumValue = (locale: Locale) => locale.replace("-", "_");

export function LanguageSelect({
  id,
  value,
  onChange,
  automatic,
}: {
  id?: string;
  value: Locale | null;
  onChange: (locale: Locale | null) => void;
  /** Offers "Automatic" and names what it resolves to. */
  automatic?: Locale;
}) {
  const t = useTranslations("common.language");
  return (
    <Select
      value={value ?? AUTO}
      onValueChange={(v) => onChange(v === AUTO ? null : (v as Locale))}
    >
      <SelectTrigger id={id} className="w-full sm:w-64">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {automatic && (
          <SelectItem value={AUTO}>
            {t("automatic", { language: LOCALE_NAMES[automatic] })}
          </SelectItem>
        )}
        {PUBLISHED.map((l) => (
          <SelectItem key={l} value={l} lang={l}>
            {LOCALE_NAMES[l]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function MyLanguageSection({
  locale,
  automatic,
}: {
  locale: Locale | null;
  automatic: Locale;
}) {
  const label = useTranslations("common.language");
  const t = useTranslations("settings.language");
  const draft = useSavedDraft<Locale | null>(locale, {
    anchor: "my-language",
    save: (value) =>
      gqlAction(`mutation($locale: Locale) { setMyLocale(locale: $locale) }`, {
        locale: value && enumValue(value),
      }),
  });
  if (PUBLISHED.length < 2) return null;
  return (
    <section id="my-language" className="space-y-2">
      <h2 className="px-1 text-sm font-semibold">
        <label htmlFor="my-language-select">{label("label")}</label>
      </h2>
      <LanguageSelect
        id="my-language-select"
        value={draft.value}
        onChange={draft.set}
        automatic={automatic}
      />
      <p className="px-1 text-xs text-muted-foreground">{t("accountHint")}</p>
    </section>
  );
}

export function DefaultLanguageRow({ locale }: { locale: Locale }) {
  const t = useTranslations("settings.language");
  const draft = useSavedDraft<Locale | null>(locale, {
    anchor: "default-language-row",
    save: (value) =>
      gqlAction(
        `mutation($locale: Locale!) { setDefaultLocale(locale: $locale) { defaultLocale } }`,
        { locale: enumValue(value ?? "en") },
      ),
  });
  if (PUBLISHED.length < 2) return null;
  return (
    <SettingItem
      id="default-language-row"
      changed={draft.dirty}
      icon={Languages}
      title={t("defaultTitle")}
      htmlFor="default-language"
      description={t("defaultDescription")}
      control={
        <LanguageSelect
          id="default-language"
          value={draft.value}
          onChange={draft.set}
        />
      }
    />
  );
}
