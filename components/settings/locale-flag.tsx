import * as React from "react";

import { cn } from "@/lib/utils";
import type { Locale } from "@/lib/i18n/locales";

const STRIPES: Partial<Record<Locale, { dir: "x" | "y"; bands: string[] }>> = {
  it: { dir: "x", bands: ["#009246", "#ffffff", "#ce2b37"] },
  fr: { dir: "x", bands: ["#0055a4", "#ffffff", "#ef4135"] },
  de: { dir: "y", bands: ["#000000", "#dd0000", "#ffce00"] },
  es: { dir: "y", bands: ["#aa151b", "#f1bf00", "#f1bf00", "#aa151b"] },
};

/** The country flag a language is picked by, as a circle. */
export function LocaleFlag({
  locale,
  className,
}: {
  locale: Locale;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "block size-6 shrink-0 overflow-hidden rounded-full ring-1 ring-border",
        className,
      )}
    >
      {locale === "en" ? (
        <UnitedKingdom />
      ) : locale === "pt-BR" ? (
        <Brazil />
      ) : (
        <Stripes {...STRIPES[locale]!} />
      )}
    </span>
  );
}

function Stripes({ dir, bands }: { dir: "x" | "y"; bands: string[] }) {
  const size = 512 / bands.length;
  return (
    <svg viewBox="0 0 512 512" className="block size-full">
      {bands.map((fill, i) =>
        dir === "x" ? (
          <rect key={i} x={i * size} width={size} height="512" fill={fill} />
        ) : (
          <rect key={i} y={i * size} width="512" height={size} fill={fill} />
        ),
      )}
    </svg>
  );
}

function UnitedKingdom() {
  const half = React.useId();
  return (
    <svg
      viewBox="0 0 60 30"
      preserveAspectRatio="xMidYMid slice"
      className="block size-full"
    >
      <clipPath id={half}>
        <path d="M30 15h30v15zv15H0zH0V0zV0h30z" />
      </clipPath>
      <rect width="60" height="30" fill="#012169" />
      <path d="M0 0l60 30m0-30L0 30" stroke="#fff" strokeWidth="6" />
      <path
        d="M0 0l60 30m0-30L0 30"
        clipPath={`url(#${half})`}
        stroke="#c8102e"
        strokeWidth="4"
      />
      <path d="M30 0v30M0 15h60" stroke="#fff" strokeWidth="10" />
      <path d="M30 0v30M0 15h60" stroke="#c8102e" strokeWidth="6" />
    </svg>
  );
}

function Brazil() {
  const globe = React.useId();
  return (
    <svg viewBox="0 0 512 512" className="block size-full">
      <rect width="512" height="512" fill="#009c3b" />
      <path d="M256 92l196 164-196 164L60 256z" fill="#ffdf00" />
      <clipPath id={globe}>
        <circle cx="256" cy="256" r="96" />
      </clipPath>
      <circle cx="256" cy="256" r="96" fill="#002776" />
      <path
        d="M150 236c80-22 160-6 216 44"
        clipPath={`url(#${globe})`}
        fill="none"
        stroke="#fff"
        strokeWidth="22"
      />
    </svg>
  );
}
