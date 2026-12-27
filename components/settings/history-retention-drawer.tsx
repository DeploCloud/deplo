"use client";

import * as React from "react";
import { Activity, History } from "lucide-react";
import { useTranslations } from "next-intl";
import { SettingItem } from "@/components/settings/deplo-settings-panel/setting-item";
import {
  clampTo,
  emptyNumber,
  UnitNumberInput,
} from "@/components/settings/logs-retention-card";
import { Collapse } from "@/components/shared/collapse";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";
import { gqlAction } from "@/lib/graphql-client";
import {
  MAX_DEPLOYMENTS_KEPT,
  MIN_DEPLOYMENTS_KEPT,
} from "@/lib/types/deployment";
import {
  MAX_ACTIVITY_KEEP_DAYS,
  MIN_ACTIVITY_KEEP_DAYS,
} from "@/lib/types/activity";
import { ExpandChevron } from "@/components/motion/expand-chevron";

const keptDeployments = (v: string) =>
  clampTo(MIN_DEPLOYMENTS_KEPT, MAX_DEPLOYMENTS_KEPT, v);
const keptDays = (v: string) =>
  clampTo(MIN_ACTIVITY_KEEP_DAYS, MAX_ACTIVITY_KEEP_DAYS, v);

function useRetentionDraft(
  field: "deploymentsKept" | "activityKeepDays",
  saved: number,
  clamp: (v: string) => number,
) {
  return useSavedDraft(String(saved), {
    anchor:
      field === "deploymentsKept"
        ? "deployments-kept-row"
        : "activity-kept-row",
    problem: emptyNumber,
    save: (value) =>
      gqlAction(
        `mutation($n: Int!) {
           setHistoryRetention(${field}: $n) { ${field} }
         }`,
        { n: clamp(value) },
      ),
  });
}

export function HistoryRetentionDrawer({
  deploymentsKept,
  activityKeepDays,
}: {
  deploymentsKept: number;
  activityKeepDays: number;
}) {
  const t = useTranslations("platform.history");
  const tc = useTranslations("common");
  const [open, setOpen] = React.useState(false);
  const deployments = useRetentionDraft(
    "deploymentsKept",
    deploymentsKept,
    keptDeployments,
  );
  const activity = useRetentionDraft(
    "activityKeepDays",
    activityKeepDays,
    keptDays,
  );
  const days = keptDays(activity.value);

  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center justify-between gap-2 p-4 text-left text-sm transition-colors hover:bg-surface sm:px-5"
      >
        <span className="flex min-w-0 items-center gap-2">
          <span className="font-medium">{tc("advanced")}</span>
          {!open && (
            <span className="truncate text-xs text-muted-foreground">
              {t("summary", {
                count: keptDeployments(deployments.value),
                period:
                  days % 365 === 0
                    ? t("years", { count: days / 365 })
                    : t("days", { count: days }),
              })}
            </span>
          )}
        </span>
        <ExpandChevron
          down
          open={open}
          className="size-4 shrink-0 text-muted-foreground"
        />
      </button>
      <Collapse
        open={open}
        className="divide-y divide-border border-t border-border"
      >
        <SettingItem
          id="deployments-kept-row"
          changed={deployments.dirty}
          icon={History}
          title={t("deployments.title")}
          htmlFor="deployments-kept"
          info={t("deployments.info")}
          docs="instance.history"
          description={t("deployments.description")}
          control={
            <UnitNumberInput
              id="deployments-kept"
              min={MIN_DEPLOYMENTS_KEPT}
              max={MAX_DEPLOYMENTS_KEPT}
              value={deployments.value}
              onChange={deployments.set}
              unit={t("deployments.unit")}
              wide
            />
          }
        />
        <SettingItem
          id="activity-kept-row"
          changed={activity.dirty}
          icon={Activity}
          title={t("activity.title")}
          htmlFor="activity-kept"
          info={t("activity.info")}
          docs="instance.history"
          description={t("activity.description")}
          control={
            <UnitNumberInput
              id="activity-kept"
              min={MIN_ACTIVITY_KEEP_DAYS}
              max={MAX_ACTIVITY_KEEP_DAYS}
              value={activity.value}
              onChange={activity.set}
              unit={t("activity.unit")}
              wide
            />
          }
        />
      </Collapse>
    </div>
  );
}
