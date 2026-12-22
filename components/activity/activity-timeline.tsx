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
import { cn, gitProfileUrl } from "@/lib/utils";
import type { Activity, ActivityRun, ActivityType } from "@/lib/types/activity";
import type { DatabaseType } from "@/lib/types/database";
import type { VarAuthor } from "@/lib/types/identity";
import { useFormats, type Formatter } from "@/lib/i18n/format";
import { Details, DetailsChevron } from "@/components/motion/details";
import { ExtensionIcon } from "@/components/layout/extension-pages";
import { RunDetails } from "./activity-run";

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

// A keyed entry knows where its name landed; trust it only while the name is still there.
function keyedMention(item: ActivityItem, name: string): number | null {
  const at = item.mentionAt;
  if (at == null || item.message.slice(at, at + name.length) !== name)
    return null;
  return at;
}

function mentioned(
  item: ActivityItem,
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

function messageWithLink(
  item: ActivityItem,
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

export function dayKey(createdAt: string): string {
  return createdAt.slice(0, 10);
}

/** "Today", "Yesterday" or the weekday, then the date; UTC like `stamp`. */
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
      {item.run ? (
        <ExtensionIcon url={item.run.iconUrl} className={glyph} />
      ) : (
        <Icon className={glyph} />
      )}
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
  loading = false,
}: {
  item: ActivityItem;
  repeats?: ActivityItem[];
  size?: "md" | "lg";
  showActor?: boolean;
  showMark?: boolean;
  appLinks?: AppLinks;
  databaseLinks?: DatabaseLinks;
  loading?: boolean;
}) {
  const t = useTranslations("monitoring.activity");
  const f = useFormats();
  const format = useFormatter();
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
  const alone = item.run
    ? !item.actorUserId
    : !item.actorUser && item.actorExtension === item.actor;
  const runDetails = (entry: ActivityItem) =>
    entry.run && (
      <RunDetails
        runId={entry.id}
        run={entry.run}
        instance={entry.teamId === null}
        appLinks={appLinks}
        databaseLinks={databaseLinks}
      />
    );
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
            {alone && !item.run && (
              <Puzzle
                aria-hidden
                className="me-1 inline size-3.5 align-[-0.125em] text-muted-foreground"
              />
            )}
            <Bone loading={loading}>{item.actor}</Bone>
          </span>
        ))}
      {showActor && item.actorExtension && !alone && (
        <span className={cn(meta, "whitespace-nowrap")}>
          {t("via")}{" "}
          <span className="font-medium">
            <ExtensionIcon
              url={item.run?.iconUrl ?? null}
              className="me-1 inline-block size-3.5 align-[-0.125em]"
            />
            {item.run?.extensionName ?? item.actorExtension}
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
          {many
            ? t("times", { count: entries.length })
            : full
              ? clock(item.createdAt)
              : stamp(format, item.createdAt)}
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
          <Details defaultOpen>
            <summary
              className={cn(
                headerLine,
                "cursor-pointer list-none [&::-webkit-details-marker]:hidden",
              )}
            >
              {header}
              <DetailsChevron className="size-3.5 self-center text-muted-foreground" />
            </summary>
            <ul className="mt-1 space-y-1">
              {entries.map((entry) => (
                <li
                  key={entry.id}
                  className={cn(
                    "flex items-baseline gap-3 text-sm text-muted-foreground",
                    !full && "justify-between",
                  )}
                >
                  {full && (
                    <time
                      dateTime={entry.createdAt}
                      className="shrink-0 tabular-nums"
                    >
                      {clock(entry.createdAt)}
                    </time>
                  )}
                  <div
                    className={cn("min-w-0", entry.run ? "flex-1" : clamp)}
                    title={fullText}
                  >
                    {sentence}
                    {runDetails(entry)}
                  </div>
                  {!full && (
                    <span className="shrink-0 text-xs">
                      {stamp(format, entry.createdAt)}
                    </span>
                  )}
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
            {runDetails(item)}
          </>
        )}
      </div>
    </li>
  );
}

export function foldRuns(
  items: ActivityItem[],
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
      last.item.run?.extensionName === item.run?.extensionName &&
      dayKey(last.item.createdAt) === dayKey(item.createdAt)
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
  children,
  loading = false,
}: {
  items: ActivityItem[];
  variant?: "full" | "compact";
  showActor?: boolean;
  showMark?: boolean;
  appLinks?: AppLinks;
  databaseLinks?: DatabaseLinks;
  children?: React.ReactNode;
  loading?: boolean;
}) {
  const full = variant === "full";
  const size = full ? "lg" : "md";
  const today = dayKey(new Date().toISOString());
  const rows: React.ReactNode[] = [];
  let day = "";
  for (const run of foldRuns(items)) {
    const key = dayKey(run.item.createdAt);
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
