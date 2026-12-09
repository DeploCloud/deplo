"use client";

import { SlidingButtonGroup } from "@/components/ui/sliding-button-group";

import * as React from "react";
import { Check, Clock } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export interface LogTimeline {
  sinceMinutes: number;
  timestamps: boolean;
  format: "absolute" | "relative";
}

const MINUTES_PER_DAY = 60 * 24;

const WEEK_MINUTES = 7 * MINUTES_PER_DAY;

const BASE_RANGES = [
  { minutes: 30 },
  { minutes: 60 },
  { minutes: MINUTES_PER_DAY },
  { minutes: WEEK_MINUTES },
];

function rangeLabel(
  t: ReturnType<typeof useTranslations<"monitoring.logs.timeline">>,
  minutes: number,
): string {
  if (minutes === 30) return t("last30Minutes");
  if (minutes === 60) return t("lastHour");
  if (minutes === MINUTES_PER_DAY) return t("lastDay");
  return t("lastDays", { count: minutes / MINUTES_PER_DAY });
}

export function defaultTimeline(maxDays: number): LogTimeline {
  const ranges = rangesFor(maxDays).filter((r) => r.minutes <= WEEK_MINUTES);
  return {
    sinceMinutes: ranges[ranges.length - 1]!.minutes,
    timestamps: true,
    format: "absolute",
  };
}

export function rangesFor(maxDays: number): { minutes: number }[] {
  const capped = BASE_RANGES.filter(
    (r) => r.minutes <= maxDays * MINUTES_PER_DAY,
  );
  const ranges = capped.length > 0 ? capped : [BASE_RANGES[0]!];
  const ceiling = maxDays * MINUTES_PER_DAY;
  if (maxDays > 1 && !ranges.some((r) => r.minutes === ceiling)) {
    ranges.push({ minutes: ceiling });
  }
  return ranges;
}

export function formatLogClock(
  iso: string,
  format: LogTimeline["format"],
  nowMs: number,
): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  if (format === "absolute") {
    const d = new Date(t);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }
  const secs = Math.max(0, Math.round((nowMs - t) / 1000));
  if (secs < 60) return `${secs}s ago`;
  if (secs < 3600) return `${Math.round(secs / 60)}m ago`;
  if (secs < 86_400) return `${Math.round(secs / 3600)}h ago`;
  return `${Math.round(secs / 86_400)}d ago`;
}

export function TimelineMenu({
  value,
  onChange,
  maxDays,
  disabled = false,
  disabledReason,
}: {
  value: LogTimeline;
  onChange: (next: LogTimeline) => void;
  maxDays: number;
  disabled?: boolean;
  disabledReason?: string;
}) {
  const t = useTranslations("monitoring.logs.timeline");
  const ranges = rangesFor(maxDays);
  const current =
    ranges.find((r) => r.minutes === value.sinceMinutes) ?? ranges[0]!;

  const trigger = (
    <button
      type="button"
      disabled={disabled}
      aria-label={t("range")}
      className={cn(
        "flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-transparent bg-field px-3 text-sm transition-colors",
        "focus:ring-2 focus:ring-ring focus:ring-offset-1 focus:ring-offset-background focus:outline-none",
        "disabled:cursor-not-allowed disabled:opacity-50",
        "text-muted-foreground hover:text-foreground",
      )}
    >
      <Clock className="size-3.5 shrink-0" />
      <span className="truncate">{rangeLabel(t, current.minutes)}</span>
    </button>
  );

  if (disabled) {
    return (
      <SimpleTooltip content={disabledReason ?? t("needsUpdate")}>
        <span className="inline-flex">{trigger}</span>
      </SimpleTooltip>
    );
  }

  return (
    <Popover>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-1">
        {ranges.map((range) => {
          const on = range.minutes === current.minutes;
          return (
            <button
              key={range.minutes}
              type="button"
              onClick={() =>
                onChange({ ...value, sinceMinutes: range.minutes })
              }
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium hover:bg-accent"
            >
              <span className="flex size-4 shrink-0 items-center justify-center">
                {on && <Check className="size-3.5" />}
              </span>
              {rangeLabel(t, range.minutes)}
            </button>
          );
        })}

        <div className="-mx-1 my-1 h-px bg-border" />

        <div className="flex items-center justify-between gap-2 px-2.5 py-2 text-sm">
          <span>{t("showTimestamps")}</span>
          <Switch
            checked={value.timestamps}
            onCheckedChange={(timestamps) => onChange({ ...value, timestamps })}
            aria-label={t("showTimestamps")}
          />
        </div>

        {value.timestamps && (
          <div className="flex items-center justify-between gap-2 px-2.5 pb-1.5 text-sm">
            <span className="text-muted-foreground">{t("format")}</span>
            <SlidingButtonGroup aria-label={t("formatLabel")}>
              {(["absolute", "relative"] as const).map((format) => (
                <button
                  key={format}
                  type="button"
                  onClick={() => onChange({ ...value, format })}
                  aria-pressed={value.format === format}
                  className={cn(
                    "cursor-pointer rounded-md px-2.5 py-0.5 text-xs capitalize",
                    value.format === format
                      ? "text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t(format)}
                </button>
              ))}
            </SlidingButtonGroup>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
