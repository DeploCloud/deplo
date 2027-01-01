"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTeamSlug } from "@/lib/nav";
import {
  OVERVIEW_SHAPE_COOKIE,
  overviewShapeKey,
  readOverviewShape,
  rememberOverviewShape,
  type OverviewPlace,
  type OverviewShape,
} from "@/lib/apps/overview-shape";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Bone } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { AddNewMenu } from "@/components/shared/add-new-menu";
import { AppSearch } from "@/components/apps/app-search";
import { AppCardSkeleton } from "@/components/apps/app-card";
import { ContainerCardSkeleton } from "@/components/apps/project-container-card";
import { FolderTrail } from "@/components/apps/apps-grid/folder-trail";
import { gridClass } from "@/components/apps/apps-grid/grid-contract";
import { MARQUEE_BOX } from "@/components/shared/card-selection";
import {
  useCardsSlide,
  useSkeletonSlide,
} from "@/components/shared/cards-slide";
import {
  ActivityTimeline,
  placeholderActivity,
} from "@/components/activity/activity-timeline";

const RECENT = placeholderActivity([
  "Redeployed the app from its latest commit",
  "Added a domain",
  "Changed an environment variable",
  "Deployed a new version",
  "Restarted the app",
  "Backup of database failed: upload to S3 did not complete",
]);

const shapeCookie = () =>
  document.cookie
    .split("; ")
    .find((c) => c.startsWith(`${OVERVIEW_SHAPE_COOKIE}=`))
    ?.slice(OVERVIEW_SHAPE_COOKIE.length + 1) ?? "";

/** Notes how many cards this place of the Overview drew, for its next skeleton. */
export function RememberOverviewShape({
  place,
  shape,
}: {
  place: Omit<OverviewPlace, "team">;
  shape: OverviewShape;
}) {
  const team = useTeamSlug() ?? "";
  const key = overviewShapeKey({ ...place, team });
  const { containers, apps, recent } = shape;
  React.useEffect(() => {
    const value = rememberOverviewShape(shapeCookie(), key, {
      containers,
      apps,
      recent,
    });
    const secure = location.protocol === "https:" ? "; secure" : "";
    document.cookie = `${OVERVIEW_SHAPE_COOKIE}=${value}; path=/; max-age=31536000; samesite=lax${secure}`;
  }, [key, containers, apps, recent]);
  return null;
}

// `cookie` is what the server read, so the skeleton in its HTML already has the right count.
export function OverviewSkeleton({ cookie }: { cookie: string }) {
  const t = useTranslations("overview.page");
  const params = useSearchParams();
  const team = useTeamSlug() ?? "";
  const view = params.get("view") === "list" ? "list" : "grid";
  const drilled = Boolean(params.get("folder") || params.get("project"));
  const flat = Boolean(params.get("q") || params.get("needs"));
  const remembered = React.useSyncExternalStore(
    () => () => {},
    shapeCookie,
    () => cookie,
  );
  const shape = readOverviewShape(
    remembered,
    overviewShapeKey({
      team,
      folder: params.get("folder"),
      project: params.get("project"),
      env: params.get("env"),
      flat,
    }),
  ) ?? { containers: drilled || flat ? 0 : 2, apps: 6, recent: 6 };
  const { ref } = useCardsSlide<HTMLDivElement>(useSkeletonSlide(), "");

  return (
    <div aria-busy className="grid gap-6 2xl:grid-cols-[minmax(0,1fr)_300px]">
      <div className="relative z-20 order-2 hidden space-y-6 2xl:block">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm lg:text-sm">
              {t("recentActivity")}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {shape.recent === 0 && (
              <p className="text-xs text-muted-foreground">{t("noActivity")}</p>
            )}
            <ActivityTimeline
              loading
              variant="compact"
              showMark={false}
              items={RECENT.slice(0, shape.recent)}
            />
            <Button variant="outline" size="sm" className="w-full" disabled>
              {t("viewAllActivity")}
            </Button>
          </CardContent>
        </Card>
      </div>

      <div className="order-1 space-y-5" inert>
        <PageHeader
          title={<Bone loading={drilled && !flat}>{t("title")}</Bone>}
          actions={
            <Bone box>
              <AddNewMenu
                canCreateApp
                canCreateDatabase
                canCreateFolder
                canCreateProject
              />
            </Bone>
          }
        />
        <AppSearch
          loading
          initialQuery={params.get("q") ?? ""}
          initialView={view}
        />
        <div ref={ref} className="relative min-h-[60vh] space-y-6">
          <div className={MARQUEE_BOX} />
          {drilled && !flat && (
            <div className="px-1 py-1">
              <FolderTrail path={[]} view={view} />
            </div>
          )}
          {shape.containers > 0 && (
            <div className={gridClass(view)}>
              {Array.from({ length: shape.containers }, (_, i) => (
                <ContainerCardSkeleton
                  key={i}
                  view={view}
                  count={i === 0 ? "2 apps · 2 environments" : undefined}
                />
              ))}
            </div>
          )}
          {shape.apps > 0 && (
            <div className={gridClass(view)}>
              {Array.from({ length: shape.apps }, (_, i) => (
                <AppCardSkeleton key={i} view={view} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
