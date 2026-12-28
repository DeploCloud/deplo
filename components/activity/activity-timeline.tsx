import * as React from "react";
import { Puzzle } from "lucide-react";
import { Bone, Skeleton } from "@/components/ui/skeleton";
import Link from "@/components/ui/link";
import { useFormatter, useTranslations } from "next-intl";

import { GitAccount } from "@/components/shared/git-account";
import { UserAvatar } from "@/components/shared/user-avatar";
import { AppLogo } from "@/components/shared/project-logo";
import { DatabaseLogo } from "@/components/storage/database-logo";
import { ACTIVITY_ICON, UNKNOWN_ACTIVITY_ICON } from "@/lib/activity-types";
import type { ActivityWords } from "@/lib/activity-filter";
import { cn, gitProfileUrl, readerIso } from "@/lib/utils";
import type { Activity, ActivityRun, ActivityType } from "@/lib/types/activity";
import type { DatabaseType } from "@/lib/types/database";
import type { VarAuthor } from "@/lib/types/identity";
import { useFormats, type Formatter } from "@/lib/i18n/format";
import { Details, DetailsChevron } from "@/components/motion/details";
import { Badge } from "@/components/ui/badge";
import { ActivityClock } from "./activity-clock";
import { RunRow } from "./activity-run";

export interface ActivityItem {
  id: string;
  type: ActivityType;
  message: string;
  mentionAt?: number | null;
  actor: string;
  actorUserId?: string | null;
  actorUser: VarAuthor | null;
  actorProvider: string | null;
  actorExtension?: string | null;
  createdAt: string;
  appId: string | null;
  databaseId: string | null;
  // Null on what happened with no team: a run's steps are then the ones with none.
  teamId?: string | null;
  run?: ActivityRun | null;
  cursor: string;
}

export type AppLinks = Record<
  string,
  { name: string; slug: string; logo?: string | null }
>;

export type DatabaseLinks = Record<
  string,
  { name: string; logo: string | null; type: DatabaseType }
>;

export function toAppLinks(
  apps: { id: string; name: string; slug: string; logo: string | null }[],
): AppLinks {
  return Object.fromEntries(
    apps.map((a) => [a.id, { name: a.name, slug: a.slug, logo: a.logo }]),
  );
}

export function toDatabaseLinks(
  databases: {
    id: string;
    name: string;
    logo: string | null;
    type: DatabaseType;
  }[],
): DatabaseLinks {
  return Object.fromEntries(
    databases.map((d) => [d.id, { name: d.name, logo: d.logo, type: d.type }]),
  );
}

export const namesBySlug = (extensions: { slug: string; name: string }[]) =>
  Object.fromEntries(extensions.map((e) => [e.slug, e.name]));

export function toActivityItem(a: Activity): ActivityItem {
  return {
    id: a.id,
    type: a.type,
    message: a.message,
    mentionAt: a.mentionAt,
    actor: a.actor,
    actorUserId: a.actorUserId,
    actorUser: a.actorUser,
    actorProvider: a.actorProvider,
    actorExtension: a.actorExtension,
    createdAt: a.createdAt,
    appId: a.appId,
    databaseId: a.databaseId,
    teamId: a.teamId,
    run: a.run,
    cursor: `${a.createdAt}|${a.seq}`,
  };
}

export function mentionAt(message: string, name: string): number {
  const edge = (c: string | undefined) => c === undefined || !/[\w-]/.test(c);
  for (let i = message.indexOf(name); i >= 0; i = message.indexOf(name, i + 1))
    if (edge(message[i - 1]) && edge(message[i + name.length])) return i;
  return -1;
}

/** A sentence of the log and what it names. */
type Said = Pick<
  ActivityItem,
  "message" | "mentionAt" | "appId" | "databaseId"
>;

// A keyed entry knows where its name landed; trust it only while the name is still there.
function keyedMention(item: Said, name: string): number | null {
  const at = item.mentionAt;
  if (at == null || item.message.slice(at, at + name.length) !== name)
    return null;
  return at;
}

function mentioned(
  item: Said,
  appLinks: AppLinks | undefined,
  databaseLinks: DatabaseLinks | undefined,
): { name: string; href: string; mark: React.ReactNode } | undefined {
  const app = item.appId ? appLinks?.[item.appId] : undefined;
  if (app)
    return {
      name: app.name,
      href: `/apps/${app.slug}`,
      mark: <AppLogo logo={app.logo ?? null} size={16} />,
    };
  const db = item.databaseId ? databaseLinks?.[item.databaseId] : undefined;
  if (db)
    return {
      name: db.name,
      href: `/storage/databases/${item.databaseId}`,
      mark: <DatabaseLogo type={db.type} logo={db.logo} size={16} />,
    };
  return undefined;
}

export function messageWithLink(
  item: Said,
  appLinks: AppLinks | undefined,
  databaseLinks: DatabaseLinks | undefined,
  showMark: boolean,
): React.ReactNode {
  const target = mentioned(item, appLinks, databaseLinks);
  if (!target) return item.message;
  const at =
    keyedMention(item, target.name) ?? mentionAt(item.message, target.name);
  if (at < 0) return item.message;
  return (
    <>
      {item.message.slice(0, at)}
      <Link
        href={target.href}
        className="font-medium text-foreground underline-offset-2 hover:underline"
      >
        {showMark && (
          <span className="mr-1 inline-block align-text-bottom">
            {target.mark}
          </span>
        )}
        {target.name}
      </Link>
      {item.message.slice(at + target.name.length)}
    </>
  );
}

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

function ActivityMarker({
  item,
  size,
  showActor,
  loading,
}: {
  item: ActivityItem;
  size: "md" | "lg";
  showActor: boolean;
  loading: boolean;
}) {
  const box = size === "lg" ? "size-8" : "size-6";
  const rail = size === "lg" ? "ring-4 ring-background" : "";
  if (loading)
    return (
      <Skeleton className={cn("relative shrink-0 rounded-full", rail, box)} />
    );
  if (item.actorUser && showActor)
    return (
      <UserAvatar
        name={item.actorUser.name}
        username={item.actorUser.username}
        avatarUrl={item.actorUser.avatarUrl}
        size={size}
        className={cn("relative shrink-0", rail)}
      />
    );
  const Icon = ACTIVITY_ICON[item.type] ?? UNKNOWN_ACTIVITY_ICON;
  const glyph = size === "lg" ? "size-4" : "size-3";
  return (
    <span
      className={cn(
        "relative flex shrink-0 items-center justify-center rounded-full border border-border bg-secondary",
        rail,
        box,
      )}
    >
      <Icon className={glyph} />
    </span>
  );
}

export function ActivityRow({
  item,
  repeats,
  size = "lg",
  showActor = true,
  showMark = true,
  appLinks,
  databaseLinks,
  extensionNames,
  loading = false,
}: {
  item: ActivityItem;
  repeats?: ActivityItem[];
  size?: "md" | "lg";
  showActor?: boolean;
  showMark?: boolean;
  appLinks?: AppLinks;
  databaseLinks?: DatabaseLinks;
  extensionNames?: Record<string, string>;
  loading?: boolean;
}) {
  const t = useTranslations("monitoring.activity");
  const f = useFormats();
  const entries = repeats ?? [item];
  const many = entries.length > 1;
  const sentence = messageWithLink(item, appLinks, databaseLinks, showMark);
  // The full page sits under a day heading, so the time alone dates a row.
  const full = size === "lg";
  const meta = cn("text-muted-foreground", full ? "text-sm" : "text-xs");
  // The compact card keeps a long message (a cleanup error) to six lines; the full text is on hover.
  const clamp = full ? "max-w-lg text-balance" : "line-clamp-6 break-words";
  const fullText = full ? undefined : item.message;
  const headerLine = cn(
    "flex flex-wrap content-center items-baseline gap-x-1.5 text-sm",
    size === "lg" ? "min-h-8" : "min-h-6",
  );
  // An extension with nobody behind it is the actor itself: "via" would say its name twice.
  const alone = !item.actorUser && item.actorExtension === item.actor;
  const header = (
    <>
      {showActor &&
        (item.actorProvider ? (
          <GitAccount
            login={item.actor}
            provider={item.actorProvider}
            url={gitProfileUrl(item.actorProvider, item.actor)}
            size="xs"
            className="font-medium text-foreground"
          />
        ) : (
          <span className="font-medium text-foreground">
            <Bone loading={loading}>
              {(alone && extensionNames?.[item.actor]) || item.actor}
            </Bone>
          </span>
        ))}
      {showActor && alone && (
        <Badge variant="secondary" className="self-center">
          <Puzzle className="size-3" />
          {t("facets.extension")}
        </Badge>
      )}
      {showActor && item.actorExtension && !alone && (
        <span className={cn(meta, "whitespace-nowrap")}>
          {t("via")}{" "}
          <span className="font-medium">
            <Puzzle
              aria-hidden
              className="me-1 inline size-3.5 align-[-0.125em]"
            />
            {extensionNames?.[item.actorExtension] ?? item.actorExtension}
          </span>
        </span>
      )}
      <time
        dateTime={item.createdAt}
        title={new Date(item.createdAt).toUTCString()}
        className={meta}
        suppressHydrationWarning
      >
        <Bone loading={loading}>{f.timeAgoShort(item.createdAt)}</Bone>
      </time>
      <span className={cn(meta, "tabular-nums")}>
        <Bone loading={loading}>
          ·{" "}
          {many ? (
            t("times", { count: entries.length })
          ) : (
            <ActivityClock iso={item.createdAt} full={full} />
          )}
        </Bone>
      </span>
    </>
  );
  return (
    <li className="relative flex items-start gap-3">
      <ActivityMarker
        item={item}
        size={size}
        showActor={showActor}
        loading={loading}
      />
      <div className="min-w-0 flex-1">
        {many ? (
          <Details>
            <summary className="block cursor-pointer list-none [&::-webkit-details-marker]:hidden">
              <span className={headerLine}>
                {header}
                <DetailsChevron className="size-3.5 self-center text-muted-foreground" />
              </span>
              <span
                className={cn(
                  "mt-1 block text-sm text-muted-foreground",
                  clamp,
                )}
                title={fullText}
              >
                {sentence}
              </span>
            </summary>
            <ul className="mt-1 space-y-1">
              {entries.map((entry) => (
                <li
                  key={entry.id}
                  className="flex items-baseline gap-3 text-sm text-muted-foreground"
                >
                  <time
                    dateTime={entry.createdAt}
                    className={cn("shrink-0 tabular-nums", !full && "text-xs")}
                  >
                    <ActivityClock iso={entry.createdAt} full={full} />
                  </time>
                </li>
              ))}
            </ul>
          </Details>
        ) : (
          <>
            <p className={headerLine}>{header}</p>
            <p
              className={cn("mt-1 text-sm text-muted-foreground", clamp)}
              title={fullText}
            >
              <Bone loading={loading}>{sentence}</Bone>
            </p>
          </>
        )}
      </div>
    </li>
  );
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
