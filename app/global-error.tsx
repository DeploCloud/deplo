"use client";

import type * as React from "react";
import { useEffect, useSyncExternalStore } from "react";
import { PageUpdatingGraphic, PanelDownGraphic } from "@/components/art/scenes";
import { recoverableError, reloadWhenBack } from "@/lib/ui/stale-build";
import { lastBrandName } from "@/components/brand/brand-provider";
import {
  DEFAULT_LOCALE,
  negotiateLocale,
  type Locale,
} from "@/lib/i18n/locales";
import de from "@/lib/i18n/messages/de/global-error.json";
import en from "@/lib/i18n/messages/en/global-error.json";
import es from "@/lib/i18n/messages/es/global-error.json";
import fr from "@/lib/i18n/messages/fr/global-error.json";
import it from "@/lib/i18n/messages/it/global-error.json";
import ptBR from "@/lib/i18n/messages/pt-BR/global-error.json";

// Outside the root layout there is no provider: the page's language, else the browser's.
const COPY: Record<Locale, typeof en> = { en, it, es, de, fr, "pt-BR": ptBR };
const pageLocale = () =>
  negotiateLocale(document.documentElement.lang) ??
  negotiateLocale(navigator.language) ??
  DEFAULT_LOCALE;
// No stylesheet either, so the drawing gets its colours here.
const INKS = {
  "--background": "#000",
  "--foreground": "#ededed",
  "--secondary": "#0d0d0d",
  "--border": "#1c1c1c",
  "--ring": "#323232",
  "--muted-foreground": "#686868",
  "--success": "#50e3c2",
  "--destructive": "#ff4444",
} as React.CSSProperties;
const noChange = () => () => {};

export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  const recoverable = recoverableError(error);
  const stale = recoverable === "stale";
  const locale = useSyncExternalStore(
    noChange,
    pageLocale,
    () => DEFAULT_LOCALE,
  );
  const copy = COPY[locale];
  const text = stale
    ? copy.updated
    : recoverable
      ? copy.interrupted
      : copy.failed;
  useEffect(() => {
    if (recoverable) return reloadWhenBack();
  }, [recoverable]);

  return (
    <html lang={locale}>
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#000",
          color: "#ededed",
          fontFamily: "ui-sans-serif, system-ui, sans-serif",
        }}
      >
        <div style={{ textAlign: "center", padding: "2rem" }}>
          <div style={{ ...INKS, width: "15rem", margin: "0 auto 1.5rem" }}>
            {recoverable ? <PageUpdatingGraphic /> : <PanelDownGraphic />}
          </div>
          <h1 style={{ fontSize: "1.25rem", fontWeight: 600, margin: 0 }}>
            {text.title.replace("{brand}", lastBrandName())}
          </h1>
          <p
            style={{
              color: "#a1a1aa",
              marginTop: "0.5rem",
              fontSize: "0.875rem",
            }}
          >
            {text.body}
          </p>
          <button
            type="button"
            onClick={
              recoverable ? () => window.location.reload() : () => retry()
            }
            style={{
              marginTop: "1.5rem",
              cursor: "pointer",
              background: "#ededed",
              color: "#0a0a0a",
              border: "none",
              borderRadius: "0.5rem",
              padding: "0.5rem 1rem",
              fontSize: "0.875rem",
              fontWeight: 500,
            }}
          >
            {recoverable ? copy.reload : copy.tryAgain}
          </button>
        </div>
      </body>
    </html>
  );
}
