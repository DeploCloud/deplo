import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import {
  activityCountsByActor,
  activityCountsByType,
  listActivity,
  listActivityActors,
  localizeActivity,
} from "@/lib/data/activity";
import { listActivityExtensions } from "@/lib/data/activity-runs";
import { EmptyState } from "@/components/shared/empty-state";
import {
  ActivityFilters,
  type DatabaseResourceOption,
  type ResourceOption,
} from "@/components/activity/activity-filters";
import { ActivityFeed } from "@/components/activity/activity-feed";
import { ActivityViews } from "@/components/activity/activity-views";
import {
  ActivitySummary,
  type SummaryCount,
} from "@/components/activity/activity-summary";
import {
  namesBySlug,
  toActivityItem,
  type AppLinks,
  type DatabaseLinks,
} from "@/components/activity/activity-item";
import { ACTIVITY_TYPES } from "@/lib/activity-types";
import {
  ACTIVITY_PAGE_SIZE,
  activityCountWindow,
  activityCountWindowLabel,
  activityHref,
  hasActivityFilters,
  parseActivityParams,
  scopedActivityFilter,
  type ActivityScope,
} from "@/lib/activity-filter";
import type { FacetOption } from "@/components/env/env-filters/types";
import {
  ScopedActivityNoMatchArt,
  ScopedActivityNoneArt,
} from "@/components/art/team";

type Actor = Awaited<ReturnType<typeof listActivityActors>>[number];
type ActorCount = Awaited<ReturnType<typeof activityCountsByActor>>[number];

export async function ScopedActivity({
  scope,
  base,
  searchParams,
  emptyDescription,
  apps,
  folders,
  projects,
  databases,
  appLinks,
  databaseLinks,
}: {
  scope: ActivityScope;
  base: string;
  searchParams: Record<string, string | string[] | undefined>;
  emptyDescription: string;
  apps?: ResourceOption[];
  folders?: ResourceOption[];
  projects?: ResourceOption[];
  databases?: DatabaseResourceOption[];
  appLinks?: AppLinks;
  databaseLinks?: DatabaseLinks;
}) {
  const locale = await getLocale();
  const t = await getTranslations("monitoring.activity");
  const format = await getFormatter();
  const pinnedActor = scope.kind === "actor";
  const pinnedExtension = scope.kind === "extension";
  const params = parseActivityParams(
    // Its own page is the list of its runs, with no other to pick.
    pinnedExtension ? { ...searchParams, view: "extensions" } : searchParams,
  );
  const runs = params.view === "extensions";
  const filter = scopedActivityFilter(params, scope);
  const counted = { ...filter, runs: false, ...activityCountWindow(params) };
  const noActors: Actor[] = [];
  const noCounts: ActorCount[] = [];

  const [activities, actors, typeCounts, actorCounts, extensions] =
    await Promise.all([
      listActivity(ACTIVITY_PAGE_SIZE, { ...filter, lang: locale }),
      pinnedActor ? noActors : listActivityActors(),
      runs ? [] : activityCountsByType({ ...counted, types: [] }),
      pinnedActor || runs
        ? noCounts
        : activityCountsByActor({ ...counted, actorUserIds: [] }),
      listActivityExtensions(locale),
    ]);

  const byType = Object.fromEntries(typeCounts.map((c) => [c.type, c.count]));
  const byActor = Object.fromEntries(
    actorCounts.map((c) => [c.actorUserId, c.count]),
  );
  const actorById = new Map(actors.map((a) => [a.value, a]));

  const filters = (layout: "bar" | "rail") => (
    <ActivityFilters
      params={params}
      actors={
        pinnedActor
          ? undefined
          : actors.map((a): FacetOption => ({
              value: a.value,
              label: a.label,
              author: a.author ?? undefined,
            }))
      }
      apps={apps}
      folders={folders}
      projects={projects}
      databases={databases}
      extensions={pinnedExtension ? undefined : extensions}
      instanceFilter={pinnedExtension}
      actorCounts={
        runs
          ? undefined
          : zeroed(
              actors.map((a) => a.value),
              byActor,
            )
      }
      typeCounts={zeroed(
        ACTIVITY_TYPES.map((type) => type.value),
        byType,
      )}
      layout={layout}
      base={base}
    />
  );

  const views = !pinnedExtension && (
    <ActivityViews params={params} base={base} extensions={extensions} />
  );
  const narrowed = hasActivityFilters(params);
  if (activities.length === 0)
    return (
      <>
        {views}
        {(narrowed || pinnedExtension) && filters("bar")}
        <EmptyState
          graphic={
            narrowed ? <ScopedActivityNoMatchArt /> : <ScopedActivityNoneArt />
          }
          docs="team.activity"
          title={narrowed ? t("noMatchTitle") : t("noneTitle")}
          description={
            narrowed
              ? t("noMatch")
              : runs && !pinnedExtension
                ? t("noneRuns")
                : emptyDescription
          }
        />
      </>
    );

  const events: SummaryCount[] = typeCounts.map((c) => {
    const type = ACTIVITY_TYPES.find((x) => x.value === c.type);
    return {
      value: c.type,
      label: type ? t(`types.${type.key}`) : c.type,
      count: c.count,
    };
  });
  const people: SummaryCount[] = actorCounts.map((c) => ({
    value: c.actorUserId,
    label: actorById.get(c.actorUserId)?.label ?? c.actorUserId,
    count: c.count,
    author: actorById.get(c.actorUserId)?.author,
  }));
  const summary = (className: string) => (
    <ActivitySummary
      className={className}
      label={activityCountWindowLabel(t, format, params)}
      params={params}
      base={base}
      events={events}
      people={people}
    />
  );

  const list = (
    <div className="grid items-start gap-6 lg:max-w-6xl lg:grid-cols-[minmax(0,42rem)_20rem] lg:justify-between">
      <aside className="h-fit space-y-4 sm:sticky sm:top-14 sm:z-20 lg:top-20 lg:col-start-2 lg:row-start-1">
        {filters("rail")}
        {!runs && summary("hidden lg:block")}
      </aside>
      <div className="min-w-0 lg:col-start-1 lg:row-start-1">
        <ActivityFeed
          key={activityHref(params, base)}
          initialItems={activities.map((a) =>
            toActivityItem(localizeActivity(a, locale)),
          )}
          appLinks={appLinks ?? {}}
          databaseLinks={databaseLinks ?? {}}
          showActor={!pinnedActor}
          variables={{
            actorUserIds: filter.actorUserIds.length
              ? filter.actorUserIds
              : null,
            types: params.types.length ? params.types : null,
            resourceIds: filter.resourceIds.length ? filter.resourceIds : null,
            extensions: filter.extensions.length ? filter.extensions : null,
            instance: filter.instance ?? null,
            runs,
            from: filter.from ?? null,
            to: filter.to ?? null,
          }}
          pageSize={ACTIVITY_PAGE_SIZE}
          extensionNames={namesBySlug(extensions)}
        />
      </div>
      {!runs && summary("lg:hidden")}
    </div>
  );
  return (
    <>
      {views}
      {list}
    </>
  );
}

export function zeroed(
  values: string[],
  counts: Record<string, number>,
): Record<string, number> {
  return Object.fromEntries(values.map((v) => [v, counts[v] ?? 0]));
}
