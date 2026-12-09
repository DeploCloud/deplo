"use client";

import * as React from "react";
import { Check } from "lucide-react";
import { useTranslations } from "next-intl";

import { useTheme, type Theme } from "@/components/theme-provider";
import { cn } from "@/lib/utils";
import { useHydrated } from "@/components/shared/use-hydrated";
import { MyLanguageSection } from "@/components/settings/language-select";
import type { Locale } from "@/lib/i18n/locales";

const THEMES: Theme[] = ["light", "dark", "system"];

// A thumbnail paints the theme it stands for, whatever the page's own theme is.
const PALETTE = {
  light: {
    bg: "#ffffff",
    side: "#fafafa",
    line: "#e4e4e7",
    soft: "#f4f4f5",
    ink: "#0a0a0a",
    mute: "#d4d4d8",
  },
  dark: {
    bg: "#000000",
    side: "#0a0a0a",
    line: "#262626",
    soft: "#161616",
    ink: "#ededed",
    mute: "#3f3f46",
  },
};

export function PreferencesPanel({
  language,
}: {
  /** Absent while the page loads. */
  language?: { locale: Locale | null; automatic: Locale };
}) {
  const t = useTranslations("account.preferences");
  return (
    <div className="space-y-7">
      <section className="space-y-2">
        <h2 className="px-1 text-sm font-semibold">{t("appearance")}</h2>
        <ThemePicker />
        <p className="px-1 text-xs text-muted-foreground">
          {t("appearanceHint")}
        </p>
      </section>
      {language && <MyLanguageSection {...language} />}
    </div>
  );
}

function ThemePicker() {
  const t = useTranslations("account.preferences");
  const { theme, setTheme } = useTheme();
  // The server only knows the resolved colour, so no choice is marked until hydration.
  const hydrated = useHydrated();
  return (
    <div
      role="group"
      aria-label={t("appearance")}
      className="grid grid-cols-3 gap-3 sm:gap-4"
    >
      {THEMES.map((value) => {
        const on = hydrated && theme === value;
        return (
          <button
            key={value}
            type="button"
            aria-pressed={on}
            onClick={() => setTheme(value)}
            className={cn(
              "cursor-pointer overflow-hidden rounded-xl border bg-card text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
              on
                ? "border-foreground ring-1 ring-foreground"
                : "border-border hover:border-muted-foreground",
            )}
          >
            <span className="block border-b border-border">
              <ThemeThumb value={value} />
            </span>
            <span className="flex items-center justify-between gap-2 px-3 py-2.5 sm:px-4 sm:py-3">
              <span
                className={cn(
                  "text-sm font-medium",
                  on ? "text-foreground" : "text-muted-foreground",
                )}
              >
                {t(`theme.${value}`)}
              </span>
              <span
                className={cn(
                  "grid size-5 place-items-center rounded-full border",
                  on
                    ? "border-foreground bg-foreground text-background"
                    : "border-border",
                )}
              >
                {on && <Check className="size-3" strokeWidth={3} />}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function ThemeThumb({ value }: { value: Theme }) {
  const clip = React.useId();
  return (
    <svg viewBox="0 0 220 140" aria-hidden className="block h-auto w-full">
      {value === "system" ? (
        <>
          <defs>
            <clipPath id={clip}>
              <polygon points="121,0 220,0 220,140 99,140" />
            </clipPath>
          </defs>
          <MiniWindow mode="light" />
          <g clipPath={`url(#${clip})`}>
            <MiniWindow mode="dark" />
          </g>
        </>
      ) : (
        <MiniWindow mode={value} />
      )}
    </svg>
  );
}

function MiniWindow({ mode }: { mode: "light" | "dark" }) {
  const p = PALETTE[mode];
  return (
    <g>
      <rect width="220" height="140" fill={p.bg} />
      <rect width="64" height="140" fill={p.side} />
      <rect x="64" width="1" height="140" fill={p.line} />
      <rect x="10" y="12" width="34" height="6" rx="3" fill={p.ink} />
      {[44, 30, 40, 26].map((w, i) => (
        <rect
          key={i}
          x="10"
          y={30 + i * 10}
          width={w}
          height="4"
          rx="2"
          fill={p.mute}
        />
      ))}
      <rect x="76" y="12" width="58" height="6" rx="3" fill={p.ink} />
      {[0, 1, 2, 3].map((i) => {
        const x = 76 + (i % 2) * 70;
        const y = 28 + Math.floor(i / 2) * 55;
        return (
          <g key={i}>
            <rect
              x={x}
              y={y}
              width="62"
              height="47"
              rx="6"
              fill={p.soft}
              stroke={p.line}
            />
            <rect
              x={x + 8}
              y={y + 9}
              width="28"
              height="4"
              rx="2"
              fill={p.mute}
            />
          </g>
        );
      })}
    </g>
  );
}
