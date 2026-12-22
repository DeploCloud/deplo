"use client";

import * as React from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { gqlAction } from "@/lib/graphql-client";
import {
  ActivityTimeline,
  type ActivityItem,
  type AppLinks,
  type DatabaseLinks,
} from "./activity-timeline";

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
        failure
        error
      }
    }
  }
`;

export function ActivityFeed({
  initialItems,
  appLinks,
  databaseLinks,
  variables,
  pageSize,
  showActor,
}: {
  initialItems: ActivityItem[];
  appLinks: AppLinks;
  databaseLinks: DatabaseLinks;
  variables: Record<string, unknown>;
  pageSize: number;
  showActor?: boolean;
}) {
  const t = useTranslations("monitoring.activity");
  const [items, setItems] = React.useState(initialItems);
  const [done, setDone] = React.useState(initialItems.length < pageSize);
  const [error, setError] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const sentinel = React.useRef<HTMLDivElement>(null);

  const loadMore = React.useCallback(async () => {
    setLoading(true);
    setError("");
    const res = await gqlAction<{ activity: ActivityItem[] }>(PAGE, {
      ...variables,
      limit: pageSize,
      cursor: items[items.length - 1]?.cursor,
    });
    setLoading(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    const page = res.data?.activity ?? [];
    setItems((prev) => [...prev, ...page]);
    if (page.length < pageSize) setDone(true);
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

  return (
    <ActivityTimeline
      items={items}
      appLinks={appLinks}
      databaseLinks={databaseLinks}
      showActor={showActor}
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
