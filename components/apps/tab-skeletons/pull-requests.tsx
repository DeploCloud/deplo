"use client";

import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Bone } from "@/components/ui/skeleton";
import { PreviewsTableSkeleton } from "@/components/apps/previews/previews-table-skeleton";
import { PullRequestsIntro } from "@/components/apps/previews/pull-requests-intro";
import { SettingsShortcut } from "@/components/shared/settings-shortcut";
import { useAppNav } from "@/components/apps/app-nav-store";
import {
  PreviewsNeedGithub,
  PreviewsOff,
} from "@/components/apps/previews/previews-unavailable";

export function PullRequestsSkeleton() {
  const t = useTranslations("app.shortcuts");
  const tp = useTranslations("deployments.previews");
  const slug = useParams<{ slug: string }>().slug;
  const nav = useAppNav();
  // The layout already told the nav store whether this App can have previews at all.
  const known = nav?.slug === slug ? nav : null;
  const github = known?.isGithubApp ?? true;
  const canDeploy = known?.capabilities.includes("manage_previews") ?? true;
  return (
    <div aria-busy className="space-y-4">
      <PullRequestsIntro
        branch={<Bone>main</Bone>}
        actions={
          <>
            <SettingsShortcut
              href={`/apps/${slug}/settings/pull-requests`}
              label={t("pullRequests")}
            />
            {github && canDeploy && (
              <Bone box>
                <Button variant="outline" size="sm" disabled>
                  <Plus className="size-4" />
                  {tp("newPreview")}
                </Button>
              </Bone>
            )}
          </>
        }
      />
      {!github ? (
        <PreviewsNeedGithub slug={slug} />
      ) : known && !known.previewsEnabled ? (
        <PreviewsOff slug={slug} />
      ) : (
        <PreviewsTableSkeleton />
      )}
    </div>
  );
}
