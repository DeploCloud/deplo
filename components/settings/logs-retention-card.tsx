"use client";

import { Logs } from "lucide-react";
import { Input } from "@/components/ui/input";
import { SettingItem } from "@/components/settings/deplo-settings-panel/setting-item";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";
import { gqlAction } from "@/lib/graphql-client";
import { cn } from "@/lib/utils";
import { MAX_LOG_RANGE_DAYS, MIN_LOG_RANGE_DAYS } from "@/lib/types/deployment";

const clampDays = (value: string) =>
  Math.min(
    MAX_LOG_RANGE_DAYS,
    Math.max(
      MIN_LOG_RANGE_DAYS,
      Math.trunc(Number(value) || MIN_LOG_RANGE_DAYS),
    ),
  );

export function LogsRetentionCard({ logMaxDays }: { logMaxDays: number }) {
  const draft = useSavedDraft(String(logMaxDays), {
    anchor: "log-max-days-row",
    save: (value) =>
      gqlAction(
        `mutation($days: Int!) {
           setLogMaxDays(days: $days) { logMaxDays }
         }`,
        { days: clampDays(value) },
      ),
  });
  const parsed = clampDays(draft.value);

  return (
    <SettingItem
      id="log-max-days-row"
      changed={draft.dirty}
      icon={Logs}
      title="Log search range"
      htmlFor="log-max-days"
      info="A limit on what can be asked for, not on what a server keeps. Docker rotates a container's logs by size, so an older window can come back empty."
      docs="logs.retention"
      description="How far back the time range on a log page can reach."
      control={
        <div className="relative w-28">
          <Input
            id="log-max-days"
            type="number"
            inputMode="numeric"
            min={MIN_LOG_RANGE_DAYS}
            max={MAX_LOG_RANGE_DAYS}
            value={draft.value}
            onChange={(e) => draft.set(e.target.value)}
            className={cn(
              "pr-12",
              "[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
            )}
          />
          <span className="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-3 text-xs font-medium text-muted-foreground">
            {parsed === 1 ? "day" : "days"}
          </span>
        </div>
      }
    />
  );
}
