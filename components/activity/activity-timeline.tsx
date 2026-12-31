import * as React from "react";
import { Bone } from "@/components/ui/skeleton";
import { useFormatter, useTranslations } from "next-intl";
import type { ActivityWords } from "@/lib/activity-filter";
import { cn, readerIso } from "@/lib/utils";
import type { ActivityType } from "@/lib/types/activity";
import { type Formatter } from "@/lib/i18n/format";
import { RunRow } from "./activity-run";
import {
  type ActivityItem,
  type AppLinks,
  type DatabaseLinks,
} from "./activity-item";
import { ActivityRow } from "./activity-row";

/** A sentence of the log and what it names. */
export type Said = Pick<
  ActivityItem,
  "message" | "mentionAt" | "appId" | "databaseId"
>;

export function dayKey(createdAt: string): string {
  return createdAt.slice(0, 10);
}

/** "Today", "Yesterday" or the weekday, then the date, of two days already read on one clock. */
export function dayLabel(
  t: ActivityWords,
  format: Formatter,
  key: string,
  today: string,
): [string, string] {
  const d = new Date(`${key}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return [key, ""];
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000);
  const lead =
    key === today
      ? t("today")
      : key === yesterday.toISOString().slice(0, 10)
        ? t("yesterday")
        : format.dateTime(d, { weekday: "long", timeZone: "UTC" });
  const sameYear = key.slice(0, 4) === today.slice(0, 4);
  return [
    lead,
    format.dateTime(d, {
      day: "numeric",
      month: "long",
      year: sameYear ? undefined : "numeric",
      timeZone: "UTC",
    }),
  ];
}

const changesOf = ({ run }: ActivityItem) =>
  run?.changes.map((c) => c.message).join("\n");

export function foldRuns(
  items: ActivityItem[],
  local = false,
): { item: ActivityItem; items: ActivityItem[] }[] {
  const runs: { item: ActivityItem; items: ActivityItem[] }[] = [];
  for (const item of items) {
    const last = runs[runs.length - 1];
    if (
      last !== undefined &&
      last.item.actor === item.actor &&
      last.item.message === item.message &&
      last.item.appId === item.appId &&
      last.item.databaseId === item.databaseId &&
      last.item.run?.failure === item.run?.failure &&
      last.item.run?.denied === item.run?.denied &&
      last.item.run?.extensionName === item.run?.extensionName &&
      changesOf(last.item) === changesOf(item) &&
      dayKey(readerIso(last.item.createdAt, local)) ===
        dayKey(readerIso(item.createdAt, local))
    )
      last.items.push(item);
    else runs.push({ item, items: [item] });
  }
  return runs;
}

function DayHeading({
  day,
  today,
  loading,
}: {
  day: string;
  today: string;
  loading: boolean;
}) {
  const t = useTranslations("monitoring.activity");
  const format = useFormatter();
  const [lead, date] = dayLabel(t, format, day, today);
  // mb-0: the rail runs on from the heading straight into the first marker.
  return (
    <li className="sticky top-14 z-10 -mx-1 mb-0 bg-background/95 px-1 py-2 backdrop-blur-sm sm:top-[7.25rem] lg:top-14">
      <h2
        className="text-sm font-medium text-foreground"
        suppressHydrationWarning
      >
        <Bone loading={loading}>
          {lead}{" "}
          <span className="font-normal text-muted-foreground">· {date}</span>
        </Bone>
      </h2>
    </li>
  );
}

export function ActivityTimeline({
  items,
  variant = "full",
  showActor = true,
  showMark = true,
  appLinks,
  databaseLinks,
  extensionNames,
  children,
  loading = false,
  local = false,
}: {
  items: ActivityItem[];
  variant?: "full" | "compact";
  showActor?: boolean;
  showMark?: boolean;
  appLinks?: AppLinks;
  databaseLinks?: DatabaseLinks;
  /** By slug, for what an extension did in the log. */
  extensionNames?: Record<string, string>;
  children?: React.ReactNode;
  loading?: boolean;
  /** Days split at the reader's midnight: a client caller passes `useHydrated()`. */
  local?: boolean;
}) {
  const full = variant === "full";
  const size = full ? "lg" : "md";
  const today = dayKey(readerIso(new Date().toISOString(), local));
  const rows: React.ReactNode[] = [];
  let day = "";
  for (const run of foldRuns(items, local)) {
    const key = dayKey(readerIso(run.item.createdAt, local));
    if (full && key !== day)
      rows.push(
        <DayHeading
          key={`d-${key}`}
          day={key}
          today={today}
          loading={loading}
        />,
      );
    day = key;
    if (run.item.run) {
      rows.push(
        <RunRow
          key={run.item.id}
          item={run.item}
          run={run.item.run}
          repeats={run.items}
          appLinks={appLinks}
          databaseLinks={databaseLinks}
        />,
      );
      continue;
    }
    rows.push(
      <ActivityRow
        key={run.item.id}
        item={run.item}
        repeats={run.items}
        size={size}
        showActor={showActor}
        showMark={showMark}
        appLinks={appLinks}
        databaseLinks={databaseLinks}
        extensionNames={extensionNames}
        loading={loading}
      />,
    );
  }
  return (
    <ol className={cn("relative", full ? "space-y-6" : "space-y-4")}>
      {full && (
        <span
          aria-hidden
          className="absolute inset-y-0 left-4 w-px -translate-x-1/2 bg-border"
        />
      )}
      {rows}
      {children}
    </ol>
  );
}

/** Stand-in entries for a timeline that is still loading, one message per row. */
export function placeholderActivity(messages: string[]): ActivityItem[] {
  return messages.map((message, i) => ({
    id: `loading-${i}`,
    type: "app" as ActivityType,
    message,
    actor: i % 3 === 2 ? "Scheduler" : "Someone",
    actorUser: null,
    actorProvider: null,
    createdAt: "2026-01-15T12:00:00.000Z",
    appId: null,
    databaseId: null,
    cursor: `${i}`,
  }));
}
