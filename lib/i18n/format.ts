import * as React from "react";
import {
  useFormatter,
  useLocale,
  useNow,
  type createFormatter,
  type DateTimeFormatOptions,
} from "next-intl";
import prettyBytes from "pretty-bytes";

export type Formatter = ReturnType<typeof createFormatter>;
type When = Date | string | number;

// A 24-hour clock, as the panel always showed it.
const SHORT = {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
} as const;
// The fields a bare toLocaleDateString() / toLocaleString() prints, in the reader's language.
const DATE = { year: "numeric", month: "numeric", day: "numeric" } as const;
const FULL = {
  ...DATE,
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
} as const;
const SIZE_UNITS = ["B", "KB", "MB", "GB", "TB"];
const UPTIME_UNITS = [
  ["day", 86_400],
  ["hour", 3_600],
  ["minute", 60],
  ["second", 1],
] as const;

function toDate(input: When): Date | null {
  const d = input instanceof Date ? input : new Date(input);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Dates and sizes in the reader's language, on top of next-intl's formatter; junk prints "". */
export function formats(
  format: Formatter,
  locale: string,
  now: () => number = Date.now,
) {
  const ago = (input: When, style: "long" | "narrow") => {
    const d = toDate(input);
    return d ? format.relativeTime(d, { now: now(), style }) : "";
  };
  const at = (input: When, options: DateTimeFormatOptions) => {
    const d = toDate(input);
    return d ? format.dateTime(d, options) : "";
  };
  return {
    timeAgo: (input: When) => ago(input, "long"),
    timeAgoShort: (input: When) => ago(input, "narrow"),
    /** How long since `input`, as "3h": an uptime, never an "ago". */
    since(input: When) {
      const d = toDate(input);
      if (!d) return "";
      const s = Math.max(0, (now() - d.getTime()) / 1000);
      const [unit, size] =
        UPTIME_UNITS.find(([, n]) => s >= n) ?? UPTIME_UNITS[3];
      return format.number(Math.floor(s / size), {
        style: "unit",
        unit,
        unitDisplay: "narrow",
      });
    },
    dateTime: (input: When) => at(input, SHORT),
    date: (input: When) => at(input, DATE),
    full: (input: When) => at(input, FULL),
    list: (items: string[]) => format.list(items, { type: "conjunction" }),
    /** `n.toFixed(digits)` in the reader's language. */
    fixed: (n: number, digits: number) =>
      format.number(n, {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      }),
    bytes: (n: number) =>
      Number.isFinite(n)
        ? prettyBytes(Math.max(0, n), { binary: true, locale })
        : "",
    /** A size the way a computer shows it to anyone: steps of 1024, KB/MB/GB, one decimal at most. */
    size(n: number) {
      if (!Number.isFinite(n)) return "";
      let v = Math.max(0, n);
      let i = 0;
      while (v >= 1024 && i < SIZE_UNITS.length - 1) {
        v /= 1024;
        i++;
      }
      const digits = v >= 100 || i === 0 ? 0 : 1;
      return `${format.number(v, { maximumFractionDigits: digits })} ${SIZE_UNITS[i]}`;
    },
  };
}

export type Formats = ReturnType<typeof formats>;

const never = () => () => {};
// A server component draws once, and its React has no such hook.
const useHydrated = React.useSyncExternalStore
  ? () =>
      React.useSyncExternalStore(
        never,
        () => true,
        () => false,
      )
  : () => true;

// The page's own time until React has taken it over, so both sides write the same "ago"; the clock after that.
export function useFormats() {
  const pageTime = useNow().getTime();
  const now = useHydrated() ? Date.now : () => pageTime;
  return formats(useFormatter(), useLocale(), now);
}
