import { getFormatter, getLocale, getTranslations } from "next-intl/server";

import { withLogoSrc } from "@/lib/apps/logo-src";
import {
  activityCountsByActor,
  activityCountsByType,
  listActivity,
  listActivityActors,
  localizeActivity,
} from "@/lib/data/activity";
import { listActivityExtensions } from "@/lib/data/activity/runs";
import { listApps } from "@/lib/data/apps/listing";
import { listDatabases } from "@/lib/data/databases/rows";
import { listFolders } from "@/lib/data/folders";
import { listProjects } from "@/lib/data/projects/read";
import { LivePulse } from "@/components/layout/team-pulse";
import { EmptyState } from "@/components/shared/empty-state";
import { ActivityFilters } from "@/components/activity/activity-filters";
import { ActivityFeed } from "@/components/activity/activity-feed";
import { ActivityViews } from "@/components/activity/activity-views";
import {
  ActivitySummary,
  type SummaryCount,
} from "@/components/activity/activity-summary";
import {
  namesBySlug,
  toActivityItem,
  toAppLinks,
  toDatabaseLinks,
} from "@/components/activity/activity-timeline";
import { ACTIVITY_TYPES } from "@/lib/activity-types";
import {
  ACTIVITY_PAGE_SIZE,
  activityCountWindow,
  activityCountWindowLabel,
  activityHref,
  activityWindow,
  hasActivityFilters,
  parseActivityParams,
  runsOf,
} from "@/lib/activity-filter";
import { isInstanceAdmin, reachesWholeTeam } from "@/lib/membership";
import type { FacetOption } from "@/components/env/env-filters/types";
import { ActivityNoMatchArt, ActivityNoneArt } from "@/components/art/team";

export async function generateMetadata() {
  const t = await getTranslations("monitoring.activity");
  return { title: t("title") };
}

export default async function ActivityPage(
  props: PageProps<"/[team]/activity">,
) {
  const locale = await getLocale();
  const t = await getTranslations("monitoring.activity");
  const format = await getFormatter();
  const params = parseActivityParams(await props.searchParams);
  const filter = {
    actorUserIds: params.actorUserIds,
    types: params.types,
    resourceIds: params.resourceIds,
    extensions: params.extensions,
    instance: params.instance,
    runs: runsOf(params),
    lang: locale,
    ...activityWindow(params),
  };
  const runs = params.view === "extensions";
  const counted = { ...filter, runs: false, ...activityCountWindow(params) };

  const [
    activities,
    actors,
    apps,
    folders,
    projects,
    teamWide,
    typeCounts,
    actorCounts,
    extensions,
    instanceFilter,
  ] = await Promise.all([
    listActivity(ACTIVITY_PAGE_SIZE, filter),
    listActivityActors(),
    listApps().then((rows) => withLogoSrc("app", rows)),
    listFolders(),
    listProjects(),
    reachesWholeTeam(),
    runs ? [] : activityCountsByType({ ...counted, types: [] }),
    runs ? [] : activityCountsByActor({ ...counted, actorUserIds: [] }),
    listActivityExtensions(locale),
    isInstanceAdmin(),
  ]);
  const databases = teamWide
    ? withLogoSrc("database", await listDatabases())
    : [];

  const byType = Object.fromEntries(typeCounts.map((c) => [c.type, c.count]));
  const byActor = Object.fromEntries(
    actorCounts.map((c) => [c.actorUserId, c.count]),
  );
  const actorById = new Map(actors.map((a) => [a.value, a]));

  const filtered = hasActivityFilters(params);
  const filters = (layout: "bar" | "rail") => (
    <ActivityFilters
      params={params}
      actors={actorOptions(actors)}
      apps={apps.map(({ id, name, logo }) => ({ id, name, logo }))}
      folders={folders.map(({ id, name }) => ({ id, name }))}
      projects={projects.map(({ id, name }) => ({ id, name }))}
      databases={databases.map(({ id, name, logo, type }) => ({
        id,
        name,
        logo,
        type,
      }))}
      extensions={extensions}
      instanceFilter={instanceFilter}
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
    />
  );

  if (activities.length === 0)
    return (
      <>
        <LivePulse kind="extension" />
        <ActivityViews params={params} extensions={extensions} />
        {filtered && filters("bar")}
        <EmptyState
          graphic={filtered ? <ActivityNoMatchArt /> : <ActivityNoneArt />}
          docs="team.activity"
          title={filtered ? t("noMatchTitle") : t("noneTitle")}
          description={
            filtered ? t("noMatch") : runs ? t("noneRuns") : t("none")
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
      events={events}
      people={people}
    />
  );

  const list = (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-12">
      <aside className="h-fit space-y-4 sm:sticky sm:top-14 sm:z-20 lg:top-20 lg:col-start-2 lg:row-start-1">
        {filters("rail")}
        {!runs && summary("hidden lg:block")}
      </aside>
      <div className="min-w-0 lg:col-start-1 lg:row-start-1">
        <ActivityFeed
          key={activityHref(params)}
          initialItems={activities.map((a) =>
            toActivityItem(localizeActivity(a, locale)),
          )}
          appLinks={toAppLinks(apps)}
          databaseLinks={toDatabaseLinks(databases)}
          variables={{
            actorUserIds: nonEmpty(params.actorUserIds),
            types: nonEmpty(params.types),
            resourceIds: nonEmpty(params.resourceIds),
            extensions: nonEmpty(params.extensions),
            instance: params.instance,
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
      <LivePulse kind="extension" />
      <ActivityViews params={params} extensions={extensions} />
      {list}
    </>
  );
}

function nonEmpty(values: string[]): string[] | null {
  return values.length ? values : null;
}

function zeroed(
  values: string[],
  counts: Record<string, number>,
): Record<string, number> {
  return Object.fromEntries(values.map((v) => [v, counts[v] ?? 0]));
}

function actorOptions(
  actors: Awaited<ReturnType<typeof listActivityActors>>,
): FacetOption[] {
  return actors.map((a) => ({
    value: a.value,
    label: a.label,
    author: a.author ?? undefined,
  }));
}
