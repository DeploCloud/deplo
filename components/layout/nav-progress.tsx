"use client";

import * as React from "react";
import { usePathname, useSearchParams } from "@/lib/nav";
import { useTranslations } from "next-intl";
import { motion } from "motion/react";
import { BACKGROUND_REFRESH_EVENT } from "./team-pulse";

const APPEAR_AFTER_MS = 500;
const FADE_OUT_MS = 250;
const GIVE_UP_MS = 30_000;

type Phase = "idle" | "running" | "done";

export function leavesThisPage(href: string, here: string): boolean {
  let to: URL, from: URL;
  try {
    from = new URL(here);
    to = new URL(href, here);
  } catch {
    return false;
  }
  if (to.origin !== from.origin) return false;
  return to.pathname + to.search !== from.pathname + from.search;
}

function navigates(e: MouseEvent): boolean {
  if (e.button !== 0) return false;
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false;
  const anchor = (e.target as Element | null)?.closest?.(
    "a[href]",
  ) as HTMLAnchorElement | null;
  if (!anchor || anchor.hasAttribute("download")) return false;
  if (anchor.target && anchor.target !== "_self") return false;
  return leavesThisPage(anchor.href, location.href);
}

export function NavProgress() {
  const t = useTranslations("common");
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const [phase, setPhase] = React.useState<Phase>("idle");
  const timers = React.useRef<ReturnType<typeof setTimeout>[]>([]);

  const after = React.useCallback((ms: number, fn: () => void) => {
    timers.current.push(setTimeout(fn, ms));
  }, []);

  const clear = React.useCallback(() => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  }, []);

  const inFlight = React.useRef(false);
  const finish = React.useCallback(() => {
    if (!inFlight.current) return;
    inFlight.current = false;
    clear();
    setPhase((p) => (p === "running" ? "done" : "idle"));
    after(FADE_OUT_MS, () => setPhase("idle"));
  }, [after, clear]);

  React.useEffect(() => finish(), [pathname, query, finish]);

  React.useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (!navigates(e)) return;
      clear();
      inFlight.current = true;
      after(APPEAR_AFTER_MS, () => setPhase("running"));
      after(GIVE_UP_MS, finish);
    };
    // A refresh the team pulse runs in the background shows the same bar, never a skeleton.
    const onRefresh = (e: Event) => {
      if (!(e as CustomEvent<boolean>).detail) return finish();
      if (inFlight.current) return;
      inFlight.current = true;
      after(APPEAR_AFTER_MS, () => setPhase("running"));
      after(GIVE_UP_MS, finish);
    };
    document.addEventListener("click", onClick);
    window.addEventListener(BACKGROUND_REFRESH_EVENT, onRefresh);
    return () => {
      document.removeEventListener("click", onClick);
      window.removeEventListener(BACKGROUND_REFRESH_EVENT, onRefresh);
      clear();
    };
  }, [after, clear, finish]);

  if (phase === "idle") return null;

  return (
    <div
      role="progressbar"
      aria-label={t("loading")}
      className="pointer-events-none fixed inset-x-0 top-0 z-[70] h-0.5"
    >
      {/* Starts a quarter in (half a second already went by) and never claims to arrive. */}
      <motion.div
        className="h-full origin-left bg-foreground shadow-[0_0_10px_var(--foreground)]"
        initial={{ scaleX: 0.25 }}
        animate={
          phase === "running" ? { scaleX: 0.9 } : { scaleX: 1, opacity: 0 }
        }
        transition={
          phase === "running"
            ? { duration: 12, ease: [0, 0.7, 0.2, 1] }
            : { duration: 0.2, ease: "easeOut" }
        }
      />
    </div>
  );
}
