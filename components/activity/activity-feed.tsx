"use client";

import * as React from "react";
import { useTranslations } from "next-intl";

import { useHydrated } from "@/components/shared/use-hydrated";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { gqlAction } from "@/lib/graphql-client";
import { ActivityTimeline } from "./activity-timeline";
import {
  type ActivityItem,
  type AppLinks,
  type DatabaseLinks,
} from "./activity-item";

const PAGE = /* GraphQL */ `
  query ActivityPage(
    $limit: Int
    $cursor: String
    $actorUserIds: [ID!]
    $types: [ActivityType!]
    $from: String
    $to: String
    $resourceIds: [ID!]
    $extensions: [String!]
    $instance: Boolean
    $runs: Boolean
  ) {
    activity(
      limit: $limit
      cursor: $cursor
      actorUserIds: $actorUserIds
      types: $types
      from: $from
      to: $to
      resourceIds: $resourceIds
      extensions: $extensions
      instance: $instance
      runs: $runs
    ) {
      id
      teamId
      type
      message
      mentionAt
      actor
      actorUserId
      actorProvider
      actorExtension
      createdAt
      appId
      databaseId
      cursor
      actorUser {
        id
        name
        username
        avatarColor
        avatarUrl
      }
      run {
        trigger
        action
        extensionName
        iconUrl
        denied
        failure
        error
        label
        changes {
          id
          message
          mentionAt
          appId
          databaseId
        }
      }
    }
  }
`;

interface Feed {
  items: ActivityItem[];
  done: boolean;
}

const start = (page: ActivityItem[], pageSize: number): Feed => ({
  items: page,
  done: page.length < pageSize,
});

/** A refreshed first page over what was loaded; one with nothing in common starts the list again. */
export function withFresh(
  feed: Feed,
  page: ActivityItem[],
  pageSize: number,
): Feed {
  const oldest = page.at(-1)?.id;
  const at = feed.items.findIndex((i) => i.id === oldest);
  if (at < 0) return start(page, pageSize);
  return { ...feed, items: [...page, ...feed.items.slice(at + 1)] };
}

export function ActivityFeed({
  initialItems,
  appLinks,
  databaseLinks,
  variables,
  pageSize,
  showActor,
  extensionNames,
}: {
  initialItems: ActivityItem[];
  appLinks: AppLinks;
  databaseLinks: DatabaseLinks;
  variables: Record<string, unknown>;
  pageSize: number;
  showActor?: boolean;
  extensionNames?: Record<string, string>;
}) {
  const t = useTranslations("monitoring.activity");
  const [feed, setFeed] = React.useState(() => start(initialItems, pageSize));
  const [shown, setShown] = React.useState(initialItems);
  if (initialItems !== shown) {
    setShown(initialItems);
    setFeed(withFresh(feed, initialItems, pageSize));
  }
  const { items, done } = feed;
  const [error, setError] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const sentinel = React.useRef<HTMLDivElement>(null);

  const loadMore = React.useCallback(async () => {
    setLoading(true);
    setError("");
    const cursor = items.at(-1)?.cursor;
    const res = await gqlAction<{ activity: ActivityItem[] }>(PAGE, {
      ...variables,
      limit: pageSize,
      cursor,
    });
    setLoading(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    const page = res.data?.activity ?? [];
    // A refresh may have started the list again meanwhile: this page is not its next one.
    setFeed((prev) =>
      prev.items.at(-1)?.cursor === cursor
        ? {
            items: [...prev.items, ...page],
            done: page.length < pageSize,
          }
        : prev,
    );
  }, [items, pageSize, variables]);

  React.useEffect(() => {
    const node = sentinel.current;
    if (!node || done || loading || error) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) void loadMore();
      },
      { rootMargin: "400px" },
    );
    io.observe(node);
    return () => io.disconnect();
  }, [done, loading, error, loadMore, items]);

  const local = useHydrated();
  return (
    <ActivityTimeline
      items={items}
      local={local}
      appLinks={appLinks}
      databaseLinks={databaseLinks}
      showActor={showActor}
      extensionNames={extensionNames}
    >
      {!done && (
        <li className="relative flex items-start gap-3">
          <div
            ref={sentinel}
            aria-hidden
            className="absolute inset-x-0 -top-px h-px"
          />
          {error ? (
            <p className="flex flex-wrap items-center gap-3 pl-11 text-sm text-muted-foreground">
              {error}
              <Button
                variant="outline"
                size="sm"
                onClick={() => void loadMore()}
              >
                {t("loadMore")}
              </Button>
            </p>
          ) : (
            <>
              <Skeleton className="size-8 shrink-0 rounded-full" />
              <div className="min-w-0 flex-1">
                <div className="flex min-h-8 items-center">
                  <Skeleton className="h-4 w-40" />
                </div>
                <Skeleton className="mt-1 h-4 w-64" />
              </div>
            </>
          )}
        </li>
      )}
    </ActivityTimeline>
  );
}
