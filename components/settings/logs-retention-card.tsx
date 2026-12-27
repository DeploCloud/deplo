"use client";

import { Logs } from "lucide-react";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { SettingItem } from "@/components/settings/deplo-settings-panel/setting-item";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";
import { gqlAction } from "@/lib/graphql-client";
import { cn } from "@/lib/utils";
import { MAX_LOG_RANGE_DAYS, MIN_LOG_RANGE_DAYS } from "@/lib/types/deployment";

export const clampTo = (min: number, max: number, value: string) =>
  Math.min(max, Math.max(min, Math.trunc(Number(value) || min)));

/** An emptied field is not the smallest number: the save bar holds the save and points at it. */
export const emptyNumber = (value: string) => (value.trim() ? null : "empty");

export function UnitNumberInput({
  id,
  min,
  max,
  value,
  onChange,
  unit,
  wide = false,
}: {
  id: string;
  min: number;
  max: number;
  value: string;
  onChange: (value: string) => void;
  unit: string;
  wide?: boolean;
}) {
  return (
    <div className={cn("relative", wide ? "w-32" : "w-28")}>
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn(
          wide ? "pr-16" : "pr-12",
          "[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
        )}
      />
      <span className="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-3 text-xs font-medium text-muted-foreground">
        {unit}
      </span>
    </div>
  );
}

export function LogsRetentionCard({ logMaxDays }: { logMaxDays: number }) {
  const t = useTranslations("platform.logs");
  const clampDays = (value: string) =>
    clampTo(MIN_LOG_RANGE_DAYS, MAX_LOG_RANGE_DAYS, value);
  const draft = useSavedDraft(String(logMaxDays), {
    anchor: "log-max-days-row",
    problem: emptyNumber,
    save: (value) =>
      gqlAction(
        `mutation($days: Int!) {
           setLogMaxDays(days: $days) { logMaxDays }
         }`,
        { days: clampDays(value) },
      ),
  });

  return (
    <SettingItem
      id="log-max-days-row"
      changed={draft.dirty}
      icon={Logs}
      title={t("title")}
      htmlFor="log-max-days"
      info={t("info")}
      docs="logs.retention"
      description={t("description")}
      control={
        <UnitNumberInput
          id="log-max-days"
          min={MIN_LOG_RANGE_DAYS}
          max={MAX_LOG_RANGE_DAYS}
          value={draft.value}
          onChange={draft.set}
          unit={t("unit", { count: clampDays(draft.value) })}
        />
      }
    />
  );
}
