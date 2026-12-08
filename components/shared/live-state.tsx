"use client";

import * as React from "react";
import { Check, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";

import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";

// What a screen shows while something takes time: its steps with the current one marked, and a countdown
// where the wait has a known length. Both update by themselves.

type Clock = {
  setInterval: (fn: () => void, ms: number) => number;
  clearInterval: (id: number) => void;
  visible: () => boolean;
  onVisible: (fn: () => void) => () => void;
};

const browser = (): Clock => ({
  setInterval: (fn, ms) => window.setInterval(fn, ms),
  clearInterval: (id) => window.clearInterval(id),
  visible: () => document.visibilityState === "visible",
  onVisible: (fn) => {
    document.addEventListener("visibilitychange", fn);
    return () => document.removeEventListener("visibilitychange", fn);
  },
});

/** Calls fn every `ms` while the page is visible, and at once when it comes back; returns the stop. */
export function every(
  ms: number,
  fn: () => void,
  clock: Clock = browser(),
): () => void {
  const tick = () => {
    if (clock.visible()) fn();
  };
  const id = clock.setInterval(tick, ms);
  const off = clock.onVisible(tick);
  return () => {
    clock.clearInterval(id);
    off();
  };
}

/** Calls fn every `ms` while the page is visible, and once at once when it comes back. */
export function useEvery(ms: number, fn: () => void, on = true): void {
  const ref = React.useRef(fn);
  React.useEffect(() => {
    ref.current = fn;
  });
  React.useEffect(() => {
    if (!on) return;
    return every(ms, () => ref.current());
  }, [ms, on]);
}

/** The time now, ticking every second while `on`. */
export function useNow(on = true): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (!on) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [on]);
  return now;
}

export type LiveStep = { label: string; state: "done" | "current" | "todo" };

/** A short row of steps: done ones ticked, the current one spinning, the rest waiting. */
export function LiveSteps({
  steps,
  className,
}: {
  steps: LiveStep[];
  className?: string;
}) {
  const t = useTranslations("shared.live");
  return (
    <ol
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-1 text-xs",
        className,
      )}
      aria-label={t("progress")}
    >
      {steps.map((s) => (
        <li
          key={s.label}
          aria-current={s.state === "current" ? "step" : undefined}
          className={cn(
            "flex items-center gap-1",
            s.state === "todo" ? "text-muted-foreground" : "text-foreground",
          )}
        >
          {s.state === "done" ? (
            <Check className="size-3.5 text-emerald-600 dark:text-emerald-400" />
          ) : s.state === "current" ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <span className="size-3.5 rounded-full border border-border" />
          )}
          {s.label}
        </li>
      ))}
    </ol>
  );
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** The m:ss left until `until`, ticking; null once it has passed. */
export function useCooldown(until: string | null | undefined): string | null {
  const end = until ? Date.parse(until) : NaN;
  const now = useNow(Number.isFinite(end));
  return end > now ? clock(end - now) : null;
}

/** After a refusal that says when to try again: the m:ss left, and the setter for the next answer. */
export function useRetryAt(): [
  string | null,
  (r: { retryAt?: string | null } | null) => void,
] {
  const [until, setUntil] = React.useState<string | null>(null);
  const left = useCooldown(until);
  const note = React.useCallback(
    (r: { retryAt?: string | null } | null) => setUntil(r?.retryAt ?? null),
    [],
  );
  return [left, note];
}

export const tryAgainIn = (left: string) => `Try again in ${left}`;

export const githubWaitLine = (left: string) =>
  `GitHub's hourly limit is used up. ${tryAgainIn(left)}.`;

/** A wait of known length: a bar that fills, and the time left as m:ss. */
export function Countdown({
  until,
  total,
  label,
}: {
  until: string | number;
  total: number;
  label: string;
}) {
  const t = useTranslations("shared.live");
  const end = typeof until === "number" ? until : Date.parse(until);
  const now = useNow(Number.isFinite(end));
  const left = Math.max(0, end - now);
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span className="tabular-nums" aria-live="polite">
          {left > 0 ? t("left", { time: clock(left) }) : t("anyMoment")}
        </span>
      </div>
      <Progress
        value={total > 0 ? Math.min(100, ((total - left) / total) * 100) : 100}
        className="h-1.5"
        aria-label={label}
      />
    </div>
  );
}
