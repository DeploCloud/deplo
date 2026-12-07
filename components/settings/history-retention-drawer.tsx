"use client";

import * as React from "react";
import { Activity, ChevronDown, History } from "lucide-react";
import { SettingItem } from "@/components/settings/deplo-settings-panel/setting-item";
import {
  clampTo,
  UnitNumberInput,
} from "@/components/settings/logs-retention-card";
import { Collapse } from "@/components/shared/collapse";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";
import { gqlAction } from "@/lib/graphql-client";
import { cn } from "@/lib/utils";
import {
  MAX_DEPLOYMENTS_KEPT,
  MIN_DEPLOYMENTS_KEPT,
} from "@/lib/types/deployment";
import {
  MAX_ACTIVITY_KEEP_DAYS,
  MIN_ACTIVITY_KEEP_DAYS,
} from "@/lib/types/activity";

const keptDeployments = (v: string) =>
  clampTo(MIN_DEPLOYMENTS_KEPT, MAX_DEPLOYMENTS_KEPT, v);
const keptDays = (v: string) =>
  clampTo(MIN_ACTIVITY_KEEP_DAYS, MAX_ACTIVITY_KEEP_DAYS, v);

export const daysLabel = (days: number) =>
  days % 365 === 0
    ? `${days / 365} ${days === 365 ? "year" : "years"}`
    : `${days} days`;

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

  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center justify-between gap-2 p-4 text-left text-sm transition-colors hover:bg-surface sm:px-5"
      >
        <span className="flex min-w-0 items-center gap-2">
          <span className="font-medium">Advanced</span>
          {!open && (
            <span className="truncate text-xs text-muted-foreground">
              {keptDeployments(deployments.value)} deployments per App ·{" "}
              {daysLabel(keptDays(activity.value))} of Activity
            </span>
          )}
        </span>
        <ChevronDown
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-180",
          )}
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
          title="Deployments kept"
          htmlFor="deployments-kept"
          info="Older ones are removed with their build logs by the regular cleanup."
          docs="instance.history"
          description="How many past deployments of each App stay, with their build logs. The live one and the ones you can roll back to always stay."
          control={
            <UnitNumberInput
              id="deployments-kept"
              min={MIN_DEPLOYMENTS_KEPT}
              max={MAX_DEPLOYMENTS_KEPT}
              value={deployments.value}
              onChange={deployments.set}
              unit="per App"
              wide
            />
          }
        />
        <SettingItem
          id="activity-kept-row"
          changed={activity.dirty}
          icon={Activity}
          title="Activity kept"
          htmlFor="activity-kept"
          info="Older entries are removed by the regular cleanup."
          docs="instance.history"
          description="How long an Activity entry stays, in every team."
          control={
            <UnitNumberInput
              id="activity-kept"
              min={MIN_ACTIVITY_KEEP_DAYS}
              max={MAX_ACTIVITY_KEEP_DAYS}
              value={activity.value}
              onChange={activity.set}
              unit="days"
              wide
            />
          }
        />
      </Collapse>
    </div>
  );
}
