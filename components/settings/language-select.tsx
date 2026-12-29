"use client";

import { Check } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { StackField } from "@/components/settings/deplo-settings-panel/general-parts";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";
import { gqlAction } from "@/lib/graphql-client";
import { cn } from "@/lib/utils";
import { LocaleFlag } from "@/components/settings/locale-flag";
import { LOCALE_NAMES, LOCALES, type Locale } from "@/lib/i18n/locales";

// GraphQL enum values cannot hold a hyphen.
const enumValue = (locale: Locale) => locale.replace("-", "_");

function LanguageSelect({
  id,
  value,
  onChange,
}: {
  id?: string;
  value: Locale | null;
  onChange: (locale: Locale) => void;
}) {
  return (
    <Select value={value ?? undefined} onValueChange={onChange}>
      <SelectTrigger id={id} className="h-11">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {LOCALES.map((l) => (
          <SelectItem key={l} value={l} lang={l}>
            <span className="flex items-center gap-2.5">
              <LocaleFlag locale={l} className="size-5" />
              {LOCALE_NAMES[l]}
            </span>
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
  const current = draft.value ?? automatic;
  return (
    <section id="my-language" className="space-y-2">
      <h2 className="px-1 text-sm font-semibold">{label("label")}</h2>
      <div
        role="group"
        aria-label={label("label")}
        className="grid gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3"
      >
        {LOCALES.map((l) => {
          const on = l === current;
          return (
            <button
              key={l}
              type="button"
              aria-pressed={on}
              // Picking the default again goes back to following it.
              onClick={() => !on && draft.set(l === automatic ? null : l)}
              className={cn(
                "flex cursor-pointer items-center gap-3 rounded-xl border bg-card px-3 py-2.5 text-start transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-4 sm:py-3",
                on
                  ? "border-foreground ring-1 ring-foreground"
                  : "border-border hover:border-muted-foreground",
              )}
            >
              <LocaleFlag locale={l} />
              <span
                className={cn(
                  "min-w-0 flex-1 text-sm font-medium text-balance",
                  on ? "text-foreground" : "text-muted-foreground",
                )}
              >
                <span lang={l}>{LOCALE_NAMES[l]}</span>
                {l === automatic && (
                  <span className="font-normal text-muted-foreground">
                    {" "}
                    {t("defaultMark")}
                  </span>
                )}
              </span>
              <span
                className={cn(
                  "grid size-5 shrink-0 place-items-center rounded-full border",
                  on
                    ? "border-foreground bg-foreground text-background"
                    : "border-border",
                )}
              >
                {on && <Check className="size-3" strokeWidth={3} />}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

export function DefaultLanguageRow({ locale }: { locale: Locale }) {
  const t = useTranslations("settings.language");
  const label = useTranslations("common.language");
  const draft = useSavedDraft<Locale | null>(locale, {
    anchor: "default-language-row",
    save: (value) =>
      gqlAction(
        `mutation($locale: Locale!) { setDefaultLocale(locale: $locale) { defaultLocale } }`,
        { locale: enumValue(value ?? "en") },
      ),
  });
  return (
    <StackField
      id="default-language-row"
      changed={draft.dirty}
      title={label("label")}
      htmlFor="default-language"
      info={t("defaultDescription")}
    >
      <LanguageSelect
        id="default-language"
        value={draft.value}
        onChange={draft.set}
      />
    </StackField>
  );
}
