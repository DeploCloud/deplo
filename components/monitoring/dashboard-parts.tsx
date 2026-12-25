"use client";

import { useTranslations } from "next-intl";
import { SlidingButtonGroup } from "@/components/ui/sliding-button-group";
import { GAP_MS } from "@/lib/monitoring/chart-gaps";
import { cn } from "@/lib/utils";
import { Ping } from "@/components/motion/loops";
import { SimpleTooltip } from "@/components/ui/tooltip";

export const POLL_MS = 1000;

const MAX_POLL_MS = 10_000;

export function pollIntervalFor(timestamps: readonly number[]): number {
  const gaps: number[] = [];
  for (let i = Math.max(1, timestamps.length - 6); i < timestamps.length; i++) {
    const gap = timestamps[i] - timestamps[i - 1];
    if (gap > 0) gaps.push(gap);
  }
  if (gaps.length === 0) return POLL_MS;
  gaps.sort((a, b) => a - b);
  const median = gaps[Math.floor(gaps.length / 2)];
  if (!Number.isFinite(median)) return POLL_MS;
  return Math.min(MAX_POLL_MS, Math.max(POLL_MS, Math.round(median / 2)));
}
export const STALE_AFTER_MS = GAP_MS;
export const MAX_POINTS = 1200;

/** Both runs of samples as one, oldest first, one sample per instant. */
export function mergeSamples<T extends { ts: number }>(
  prev: readonly T[],
  next: readonly T[],
): T[] {
  const byTs = new Map<number, T>();
  for (const s of [...prev, ...next]) byTs.set(s.ts, s);
  return [...byTs.values()].sort((a, b) => a.ts - b.ts).slice(-MAX_POINTS);
}

/** The newest row per server, so a row kept from an earlier visit never hides a fresher one. */
export function newestRows<T extends { serverId: string; ts: number }>(
  rows: readonly T[],
): Record<string, T> {
  const sorted = [...rows].sort((a, b) => a.ts - b.ts);
  return Object.fromEntries(sorted.map((r) => [r.serverId, r]));
}

export const WINDOWS = [
  { label: "1m", ms: 60_000 },
  { label: "5m", ms: 300_000 },
  { label: "15m", ms: 900_000 },
] as const;

export function WindowSelector({
  windowMs,
  onChange,
}: {
  windowMs: number;
  onChange: (ms: number) => void;
}) {
  const t = useTranslations("monitoring.live");
  return (
    <SlidingButtonGroup aria-label={t("window")}>
      {WINDOWS.map((w) => (
        <button
          key={w.label}
          type="button"
          onClick={() => onChange(w.ms)}
          aria-pressed={windowMs === w.ms}
          className={cn(
            "rounded-md px-2.5 py-1 text-xs font-medium",
            windowMs === w.ms
              ? "text-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {t("last", { window: w.label })}
        </button>
      ))}
    </SlidingButtonGroup>
  );
}

export function LiveStatusLine({
  stale,
  asOf,
}: {
  stale: boolean;
  asOf: number;
}) {
  const t = useTranslations("monitoring.live");
  if (stale) {
    return (
      <div className="flex items-center gap-2 text-xs text-[var(--warning)]">
        <span className="inline-flex size-2 rounded-full bg-[var(--warning)]" />
        {t("stale", { time: fmtClock(asOf) })}
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground">
      <LivePulse />
      {t("streaming")}
    </div>
  );
}

function LivePulse() {
  return (
    <span className="relative flex size-2">
      <Ping className="bg-[var(--success)]" />
      <span className="relative inline-flex size-2 rounded-full bg-[var(--success)]" />
    </span>
  );
}

/** The live pulse alone; its words, and `detail`, on hover. */
export function LiveDot({ detail }: { detail?: string }) {
  const t = useTranslations("monitoring.live");
  const tip = detail ? `${t("streaming")} · ${detail}` : t("streaming");
  return (
    <SimpleTooltip content={tip}>
      <span
        tabIndex={0}
        role="img"
        aria-label={tip}
        className="-m-1.5 inline-flex p-1.5"
      >
        <LivePulse />
      </span>
    </SimpleTooltip>
  );
}

export function fmtClock(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
