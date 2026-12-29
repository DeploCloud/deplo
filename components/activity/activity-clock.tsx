"use client";

import { useFormatter } from "next-intl";

import { useHydrated } from "@/components/shared/use-hydrated";
import type { Formatter } from "@/lib/i18n/format";
import { readerIso } from "@/lib/utils";

export function stamp(format: Formatter, iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return format.dateTime(d, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "UTC",
  });
}

export function clock(iso: string): string {
  return /T(\d{2}:\d{2})/.exec(iso)?.[1] ?? "";
}

/** When an entry happened, on the reader's clock: the time alone under a day heading (`full`), else with its date. */
export function ActivityClock({ iso, full }: { iso: string; full: boolean }) {
  const format = useFormatter();
  const at = readerIso(iso, useHydrated());
  return full ? clock(at) : stamp(format, at);
}
