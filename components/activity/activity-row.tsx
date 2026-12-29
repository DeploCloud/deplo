import { Puzzle } from "lucide-react";
import { Bone, Skeleton } from "@/components/ui/skeleton";
import { useTranslations } from "next-intl";
import { GitAccount } from "@/components/shared/git-account";
import { UserAvatar } from "@/components/shared/user-avatar";
import { ACTIVITY_ICON, UNKNOWN_ACTIVITY_ICON } from "@/lib/activity-types";
import { cn, gitProfileUrl } from "@/lib/utils";
import { useFormats } from "@/lib/i18n/format";
import { Details, DetailsChevron } from "@/components/motion/details";
import { Badge } from "@/components/ui/badge";
import { ActivityClock } from "./activity-clock";
import {
  type ActivityItem,
  type AppLinks,
  type DatabaseLinks,
} from "./activity-item";
import { messageWithLink } from "./activity-message";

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
