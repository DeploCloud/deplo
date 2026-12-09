"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { Boxes, UserRound, Zap } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { FacetCombobox } from "@/components/env/env-filters/facet-combobox";
import type { FacetOption } from "@/components/env/env-filters/types";
import { listFacet as facet } from "@/components/shared/filter-facet";
import { AppLogo } from "@/components/shared/project-logo";
import { DatabaseLogo } from "@/components/storage/database-logo";
import { ACTIVITY_TYPES } from "@/lib/activity-types";
import {
  activityHref,
  hasActivityFilters,
  type ActivityParams,
} from "@/lib/activity-filter";
import { cn } from "@/lib/utils";
import { FilterSheet } from "@/components/shared/filter-sheet";
import type { ActivityType } from "@/lib/types/activity";
import type { DatabaseType } from "@/lib/types/database";
import { DateRangeFilter } from "./date-range-filter";

export interface ResourceOption {
  id: string;
  name: string;
  logo?: string | null;
}

export interface DatabaseResourceOption {
  id: string;
  name: string;
  logo: string | null;
  type: DatabaseType;
}

export function ActivityFilters({
  params,
  actors,
  apps,
  folders,
  projects,
  databases,
  actorCounts,
  typeCounts,
  layout = "bar",
  base = "/activity",
}: {
  params: ActivityParams;
  actors?: FacetOption[];
  apps?: ResourceOption[];
  folders?: ResourceOption[];
  projects?: ResourceOption[];
  databases?: DatabaseResourceOption[];
  actorCounts?: Record<string, number>;
  typeCounts?: Record<string, number>;
  layout?: "bar" | "rail";
  base?: string;
}) {
  const t = useTranslations("monitoring.activity");
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();

  const eventOptions: FacetOption[] = ACTIVITY_TYPES.map((type) => ({
    value: type.value,
    label: t(`types.${type.key}`),
    hint: type.hint,
    group: t(`groups.${type.group}`),
  }));

  const resources: FacetOption[] = React.useMemo(
    () => [
      ...(apps ?? []).map((a) => ({
        value: a.id,
        label: a.name,
        group: t("resourceGroups.apps"),
        leading: <AppLogo logo={a.logo ?? null} size={16} />,
      })),
      ...(folders ?? []).map((f) => ({
        value: f.id,
        label: f.name,
        group: t("resourceGroups.folders"),
      })),
      ...(projects ?? []).map((p) => ({
        value: p.id,
        label: p.name,
        group: t("resourceGroups.projects"),
      })),
      ...(databases ?? []).map((d) => ({
        value: d.id,
        label: d.name,
        group: t("resourceGroups.databases"),
        leading: <DatabaseLogo type={d.type} logo={d.logo} size={16} />,
      })),
    ],
    [apps, folders, projects, databases, t],
  );

  function go(next: Partial<ActivityParams>) {
    startTransition(() =>
      router.replace(activityHref({ ...params, ...next }, base)),
    );
  }

  const on = hasActivityFilters(params);

  return (
    <div
      className={cn(
        "z-20 flex flex-col gap-2 bg-background py-3 sm:flex-row sm:items-center",
        layout === "bar" && "sm:sticky sm:top-14",
        layout === "rail" && "lg:flex-col lg:items-stretch lg:py-0",
        pending && "opacity-60",
      )}
    >
      {/* Below md the filters sit in a sheet behind one button. */}
      <FilterSheet
        active={
          Number(params.actorUserIds.length > 0) +
          Number(params.types.length > 0) +
          Number(params.resourceIds.length > 0) +
          Number(params.range !== "" || params.from !== "" || params.to !== "")
        }
        onClear={() => router.replace(base)}
      >
        {actors && (
          <div className="flex min-w-0 flex-1">
            <FacetCombobox
              facet={facet(
                "actor",
                t("facets.user"),
                t("facets.anyone"),
                UserRound,
                actors,
              )}
              counts={actorCounts}
              values={params.actorUserIds}
              onChange={(actorUserIds) => go({ actorUserIds })}
            />
          </div>
        )}
        <DateRangeFilter params={params} onChange={go} />
        <div className="flex min-w-0 flex-1">
          <FacetCombobox
            facet={facet(
              "event",
              t("facets.event"),
              t("facets.anyEvent"),
              Zap,
              eventOptions,
            )}
            counts={typeCounts}
            values={params.types}
            onChange={(types) => go({ types: types as ActivityType[] })}
          />
        </div>
        {resources.length > 0 && (
          <div className="flex min-w-0 flex-1">
            <FacetCombobox
              facet={facet(
                "resource",
                t("facets.resource"),
                t("facets.anything"),
                Boxes,
                resources,
              )}
              values={params.resourceIds}
              onChange={(resourceIds) => go({ resourceIds })}
            />
          </div>
        )}
      </FilterSheet>
      <div className="contents max-md:hidden">
        {actors && (
          <div className="flex min-w-0 flex-1">
            <FacetCombobox
              facet={facet(
                "actor",
                t("facets.user"),
                t("facets.anyone"),
                UserRound,
                actors,
              )}
              counts={actorCounts}
              values={params.actorUserIds}
              onChange={(actorUserIds) => go({ actorUserIds })}
            />
          </div>
        )}
        <DateRangeFilter params={params} onChange={go} />
        <div className="flex min-w-0 flex-1">
          <FacetCombobox
            facet={facet(
              "event",
              t("facets.event"),
              t("facets.anyEvent"),
              Zap,
              eventOptions,
            )}
            counts={typeCounts}
            values={params.types}
            onChange={(types) => go({ types: types as ActivityType[] })}
          />
        </div>
        {resources.length > 0 && (
          <div className="flex min-w-0 flex-1">
            <FacetCombobox
              facet={facet(
                "resource",
                t("facets.resource"),
                t("facets.anything"),
                Boxes,
                resources,
              )}
              values={params.resourceIds}
              onChange={(resourceIds) => go({ resourceIds })}
            />
          </div>
        )}
        {on && (
          <Button
            variant="ghost"
            onClick={() => router.replace(base)}
            className={cn("shrink-0", layout === "rail" && "lg:justify-start")}
          >
            {t("clearFilters")}
          </Button>
        )}
      </div>
    </div>
  );
}
