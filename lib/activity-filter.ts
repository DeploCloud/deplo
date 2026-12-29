import type { createTranslator } from "next-intl";

import type { Messages } from "./i18n/catalog";
import type { Formatter } from "./i18n/format";
import type { ActivityType } from "./types/activity";

export const ACTIVITY_PAGE_SIZE = 40;

// monitoring.activity, from useTranslations or getTranslations.
export type ActivityWords = ReturnType<
  typeof createTranslator<Messages, "monitoring.activity">
>;

// Labels: monitoring.activity.range with `days`.
export const ACTIVITY_RANGES: { value: string; days: number }[] = [
  { value: "1d", days: 1 },
  { value: "3d", days: 3 },
  { value: "7d", days: 7 },
  { value: "30d", days: 30 },
];

export interface ActivityParams {
  // What extensions ran is a list of its own: beside people's actions it buries them.
  view: "team" | "extensions";
  actorUserIds: string[];
  types: ActivityType[];
  resourceIds: string[];
  extensions: string[];
  instance: boolean;
  range: string;
  from: string;
  to: string;
}

export const EMPTY_ACTIVITY_PARAMS: ActivityParams = {
  view: "team",
  actorUserIds: [],
  types: [],
  resourceIds: [],
  extensions: [],
  instance: false,
  range: "",
  from: "",
  to: "",
};

export function hasActivityFilters(p: ActivityParams): boolean {
  return (
    p.actorUserIds.length > 0 ||
    p.types.length > 0 ||
    p.resourceIds.length > 0 ||
    p.extensions.length > 0 ||
    p.instance ||
    p.range !== "" ||
    p.from !== "" ||
    p.to !== ""
  );
}

// The shape alone lets 2026-02-31 through, which the database then refuses.
function realDay(v: string): string {
  if (!/^[12]\d{3}-\d{2}-\d{2}$/.test(v)) return "";
  const at = new Date(`${v}T00:00:00.000Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(v) ? v : "";
}

function one(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : v) ?? "";
}

function list(v: string | string[] | undefined): string[] {
  return one(v)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function parseActivityParams(
  sp: Record<string, string | string[] | undefined>,
): ActivityParams {
  const range = one(sp.range);
  const types = list(sp.event) as ActivityType[];
  const extensions = list(sp.extension);
  // A link from before the two lists asks for the second by what it filters.
  const runs =
    one(sp.view) === "extensions" ||
    extensions.length > 0 ||
    types.includes("extension");
  return {
    view: runs ? "extensions" : "team",
    actorUserIds: list(sp.actor),
    types: runs ? [] : types,
    resourceIds: list(sp.resource),
    extensions,
    instance: one(sp.instance) === "1",
    range: ACTIVITY_RANGES.some((r) => r.value === range) ? range : "",
    from: realDay(one(sp.from)),
    to: realDay(one(sp.to)),
  };
}

export function activityHref(p: ActivityParams, base = "/activity"): string {
  const q = new URLSearchParams();
  if (p.view === "extensions") q.set("view", p.view);
  if (p.actorUserIds.length) q.set("actor", p.actorUserIds.join(","));
  if (p.types.length) q.set("event", p.types.join(","));
  if (p.resourceIds.length) q.set("resource", p.resourceIds.join(","));
  if (p.extensions.length) q.set("extension", p.extensions.join(","));
  if (p.instance) q.set("instance", "1");
  if (p.range) q.set("range", p.range);
  else {
    if (p.from) q.set("from", p.from);
    if (p.to) q.set("to", p.to);
  }
  const s = q.toString();
  if (!s) return base;
  return `${base}${base.includes("?") ? "&" : "?"}${s}`;
}

const DEFAULT_COUNT_RANGE = ACTIVITY_RANGES.find((r) => r.value === "30d")!;

export function activityWindow(
  p: ActivityParams,
  now = Date.now(),
): { from?: string; to?: string } {
  const preset = ACTIVITY_RANGES.find((r) => r.value === p.range);
  if (preset)
    return { from: new Date(now - preset.days * 86_400_000).toISOString() };
  return {
    from: p.from ? `${p.from}T00:00:00.000Z` : undefined,
    to: p.to
      ? new Date(Date.parse(`${p.to}T00:00:00.000Z`) + 86_400_000).toISOString()
      : undefined,
  };
}

export function activityCountWindow(
  p: ActivityParams,
  now = Date.now(),
): { from?: string; to?: string } {
  const window = activityWindow(p, now);
  if (window.from || window.to) return window;
  return {
    from: new Date(now - DEFAULT_COUNT_RANGE.days * 86_400_000).toISOString(),
  };
}

export type ActivityScope =
  | { kind: "resource"; resourceId: string }
  | { kind: "actor"; userId: string }
  | { kind: "extension"; slug: string };

/** What `view` reads: extension runs alone, or the log without them. */
export const runsOf = (p: ActivityParams) =>
  p.view === "extensions" ? ("only" as const) : false;

export function scopedActivityFilter(
  p: ActivityParams,
  scope: ActivityScope,
  now = Date.now(),
): {
  actorUserIds: string[];
  types: ActivityType[];
  resourceIds: string[];
  extensions: string[];
  instance?: boolean;
  runs: "only" | false;
  from?: string;
  to?: string;
} {
  return {
    actorUserIds: scope.kind === "actor" ? [scope.userId] : p.actorUserIds,
    types: p.types,
    resourceIds: scope.kind === "resource" ? [scope.resourceId] : p.resourceIds,
    // Only an extension also works with no team.
    ...(scope.kind === "extension"
      ? { extensions: [scope.slug], instance: p.instance }
      : { extensions: p.extensions }),
    runs: runsOf(p),
    ...activityWindow(p, now),
  };
}

export function activityCountWindowLabel(
  t: ActivityWords,
  format: Formatter,
  p: ActivityParams,
): string {
  // A picked day is a UTC date, so it is printed in UTC.
  const day = (iso: string) =>
    format.dateTime(new Date(`${iso}T00:00:00Z`), {
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    });
  const preset = ACTIVITY_RANGES.find((r) => r.value === p.range);
  if (preset) return t("range", { days: preset.days });
  if (p.from && p.to) return t("between", { from: day(p.from), to: day(p.to) });
  if (p.from) return t("since", { date: day(p.from) });
  if (p.to) return t("until", { date: day(p.to) });
  return t("range", { days: DEFAULT_COUNT_RANGE.days });
}
