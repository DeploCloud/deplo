"use client";

import * as React from "react";
import { useTranslations } from "next-intl";

import { Progress } from "@/components/ui/progress";

// What a screen shows while something takes time: its steps with the current one marked, and a countdown
// where the wait has a known length. Both update by themselves.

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
