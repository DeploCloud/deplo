import { ChevronRight, Puzzle } from "lucide-react";
import { useTranslations } from "next-intl";

import { GitAccount } from "@/components/shared/git-account";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import Link from "@/components/ui/link";
import { Bone } from "@/components/ui/skeleton";
import { useFormats } from "@/lib/i18n/format";
import { gitProfileUrl } from "@/lib/utils";
import {
  type ActivityItem,
  type AppLinks,
  type DatabaseLinks,
} from "./activity-item";
import { messageWithLink } from "./activity-message";
import { ActivityMarker } from "./activity-row";
import { foldRuns } from "./activity-timeline";

type Entry = ReturnType<typeof foldRuns>[number];

const who = (a: ActivityItem) =>
  JSON.stringify([
    a.actor,
    a.actorUser?.username,
    a.actorProvider,
    a.actorExtension,
  ]);

/** Neighbours by the same actor, so whoever did several things in a row is named once. */
export function groupByActor(items: ActivityItem[]): Entry[][] {
  const groups: Entry[][] = [];
  for (const entry of foldRuns(items)) {
    const last = groups.at(-1);
    if (last && who(last[0]!.item) === who(entry.item)) last.push(entry);
    else groups.push([entry]);
  }
  return groups;
}

function Actor({ item, loading }: { item: ActivityItem; loading: boolean }) {
  const t = useTranslations("monitoring.activity");
  const via = item.actorExtension !== item.actor && item.actorExtension;
  return (
    <div className="flex items-center gap-1.5 text-[13px]/4 font-medium">
      {item.actorProvider ? (
        <GitAccount
          login={item.actor}
          provider={item.actorProvider}
          url={gitProfileUrl(item.actorProvider, item.actor)}
          size="xs"
        />
      ) : (
        <>
          <ActivityMarker item={item} size="xs" loading={loading} />
          <span className="truncate">
            <Bone loading={loading}>{item.actor}</Bone>
          </span>
        </>
      )}
      {via && (
        <span className="flex min-w-0 items-center gap-1 text-xs font-normal text-muted-foreground">
          {t("via")}
          <Puzzle aria-hidden className="size-3 shrink-0" />
          <span className="truncate">{via}</span>
        </span>
      )}
    </div>
  );
}

/** The Overview's side card: the last few entries of the log. */
export function RecentActivity({
  items,
  appLinks,
  databaseLinks,
  loading = false,
}: {
  items: ActivityItem[];
  appLinks?: AppLinks;
  databaseLinks?: DatabaseLinks;
  loading?: boolean;
}) {
  const t = useTranslations("overview.page");
  const ta = useTranslations("monitoring.activity");
  const f = useFormats();
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between space-y-0 pb-4">
        <CardTitle className="text-sm lg:text-sm">
          {t("recentActivity")}
        </CardTitle>
        <Link
          href="/activity"
          className="-my-1 flex items-center gap-0.5 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          {t("viewAllActivity")}
          <ChevronRight className="size-3.5" />
        </Link>
      </CardHeader>
      <CardContent>
        {items.length === 0 && (
          <p className="text-xs text-muted-foreground">{t("noActivity")}</p>
        )}
        <ol className="divide-y divide-border">
          {groupByActor(items).map((group) => (
            <li key={group[0]!.item.id} className="py-3.5 first:pt-0 last:pb-0">
              <Actor item={group[0]!.item} loading={loading} />
              <ul className="mt-2 space-y-2">
                {group.map(({ item, items: { length } }) => (
                  <li
                    key={item.id}
                    className="flex items-baseline justify-between gap-3 text-muted-foreground"
                  >
                    <p
                      className="line-clamp-2 min-w-0 text-sm wrap-anywhere"
                      title={item.message}
                    >
                      <Bone loading={loading}>
                        {messageWithLink(item, appLinks, databaseLinks, false)}
                      </Bone>
                    </p>
                    <span className="shrink-0 text-xs tabular-nums">
                      <Bone loading={loading}>
                        {length > 1 && (
                          <span title={ta("times", { count: length })}>
                            {length}× ·{" "}
                          </span>
                        )}
                        <time
                          dateTime={item.createdAt}
                          title={new Date(item.createdAt).toUTCString()}
                          suppressHydrationWarning
                        >
                          {f.since(item.createdAt)}
                        </time>
                      </Bone>
                    </span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
