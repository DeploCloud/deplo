import { useTranslations } from "next-intl";
import { ArrowUpRight, Plus } from "lucide-react";
import Link from "@/components/ui/link";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/empty-state";
import { FolderTrail } from "@/components/apps/apps-grid/folder-trail";
import type { TrailSeg } from "@/components/apps/apps-grid/grid-contract";
import {
  newAppHref,
  templatesHref,
  type OverviewPlacement,
} from "@/lib/overview-links";
import {
  EnvNoAppsArt,
  FirstAppArt,
  FolderEmptyArt,
  NoAppsMatchArt,
  NoSecurityUpdatesArt,
  ProjectEmptyArt,
} from "@/components/art/apps";

export function OverviewEmpty({
  query,
  needsSecurity,
  group,
  trailPath,
  view,
  placement,
  canDeploy,
  isAdmin,
  newRepos,
}: {
  query: string;
  needsSecurity: boolean;
  group: "folder" | "project" | "environment" | null;
  trailPath: TrailSeg[];
  view: "grid" | "list";
  placement: OverviewPlacement | null;
  canDeploy: boolean;
  isAdmin: boolean;
  newRepos: React.ReactNode;
}) {
  const t = useTranslations("overview.page");
  const tp = useTranslations("permissions.caps");
  const noCreateAppsNote = t("noCreateApps", {
    permission: tp("create_apps.label"),
  });

  if (query || needsSecurity)
    return (
      <EmptyState
        graphic={query ? <NoAppsMatchArt /> : <NoSecurityUpdatesArt />}
        title={query ? t("noMatch") : t("noSecurityUpdate")}
        description={query ? t("noMatchHint") : t("noSecurityUpdateHint")}
      />
    );

  if (group) {
    const folder = group === "folder";
    return (
      <div className="space-y-6">
        <div className="px-1 py-1">
          <FolderTrail path={trailPath} view={view} />
        </div>
        <EmptyState
          graphic={
            folder ? (
              <FolderEmptyArt />
            ) : group === "environment" ? (
              <EnvNoAppsArt />
            ) : (
              <ProjectEmptyArt />
            )
          }
          title={
            folder
              ? t("folderEmpty")
              : group === "environment"
                ? t("environmentEmpty")
                : t("projectEmpty")
          }
          description={
            canDeploy
              ? t(folder ? "folderEmptyHint" : "projectEmptyHint")
              : noCreateAppsNote
          }
          action={
            <div className="flex gap-2">
              {canDeploy && (
                <Button asChild>
                  <Link href={newAppHref(placement)}>
                    <Plus className="size-4" />
                    {t("newApp")}
                  </Link>
                </Button>
              )}
              <Button asChild variant="outline">
                <Link href={view === "list" ? "/?view=list" : "/"}>
                  {t("backToOverview")}
                </Link>
              </Button>
            </div>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {newRepos}
      <EmptyState
        graphic={<FirstAppArt />}
        title={t("noApps")}
        docs="deploy.sources"
        description={canDeploy ? t("noAppsHint") : noCreateAppsNote}
        action={
          canDeploy || isAdmin ? (
            <div className="flex flex-col items-center gap-4">
              {canDeploy && (
                <div className="flex gap-2">
                  <Button asChild>
                    <Link href={newAppHref(placement)}>
                      <Plus className="size-4" />
                      {t("newApp")}
                    </Link>
                  </Button>
                  <Button asChild variant="outline">
                    <Link href={templatesHref(placement)}>
                      {t("browseTemplates")}
                      <ArrowUpRight className="size-4" />
                    </Link>
                  </Button>
                </div>
              )}
              {isAdmin && (
                <Link
                  href="/settings/platform?tab=migrations"
                  className="text-sm text-balance text-muted-foreground underline underline-offset-2 hover:text-foreground"
                >
                  {t("migrate")}
                </Link>
              )}
            </div>
          ) : undefined
        }
      />
    </div>
  );
}
