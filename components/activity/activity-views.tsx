"use client";

import { useTranslations } from "next-intl";

import {
  Tabs,
  UnderlineTabsList,
  UnderlineTabsTrigger,
} from "@/components/ui/tabs";
import {
  EMPTY_ACTIVITY_PARAMS,
  activityHref,
  type ActivityParams,
} from "@/lib/activity-filter";
import { useRouter } from "@/lib/nav";

/** The log of people and Deplo, and beside it what extensions ran; nothing until one has. */
export function ActivityViews({
  params,
  base,
  extensions,
}: {
  params: ActivityParams;
  base?: string;
  extensions: unknown[];
}) {
  const t = useTranslations("monitoring.activity.views");
  const router = useRouter();
  if (extensions.length === 0 && params.view === "team") return null;
  return (
    <Tabs
      value={params.view}
      onValueChange={(view) =>
        router.replace(
          activityHref(
            // The dates and the resources mean the same in both.
            {
              ...params,
              types: [],
              extensions: [],
              actorUserIds: EMPTY_ACTIVITY_PARAMS.actorUserIds,
              view: view as ActivityParams["view"],
            },
            base,
          ),
        )
      }
      className="mb-4"
    >
      <UnderlineTabsList>
        <UnderlineTabsTrigger value="team">{t("team")}</UnderlineTabsTrigger>
        <UnderlineTabsTrigger value="extensions">
          {t("extensions")}
        </UnderlineTabsTrigger>
      </UnderlineTabsList>
    </Tabs>
  );
}
