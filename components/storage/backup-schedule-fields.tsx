"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { FieldLabel } from "@/components/ui/info-tip";
import { SchedulePicker } from "@/components/shared/schedule-picker";
import { TimezonePicker } from "@/components/servers/timezone-picker";
import { dstSkipWarning } from "@/lib/crons/cron-tz";
import {
  SCHEDULE_OPTIONS,
  backupTooFrequent,
  cronFromParts,
  DEFAULT_PARTS,
  partsFromCron,
} from "@/lib/schedule";
import { cn } from "@/lib/utils";

const TOO_FREQUENT = SCHEDULE_OPTIONS.filter((o) =>
  backupTooFrequent(cronFromParts({ ...DEFAULT_PARTS, mode: o.mode })),
).map((o) => o.mode);

export const DEFAULT_RETENTION = 7;
const MAX_RETENTION = 365;

// null while the box is empty or unreadable, so typing a new count never snaps back.
export function parseRetention(text: string): number | null {
  const n = Math.round(Number(text));
  if (text.trim() === "" || !Number.isFinite(n)) return null;
  return Math.min(MAX_RETENTION, Math.max(1, n));
}

// A new schedule's name follows its frequency: "Backup every day".
export function useSuggestScheduleName(): (cron: string) => string {
  const t = useTranslations("backups.fields");
  const tm = useTranslations("shared.schedule.modes");
  return (cron) => {
    const mode = partsFromCron(cron)?.mode;
    const key = SCHEDULE_OPTIONS.find((o) => o.mode === mode)?.key;
    if (!key) return t("fallbackName");
    const label = tm(key);
    return t("suggestedName", {
      frequency: label.charAt(0).toLowerCase() + label.slice(1),
    });
  };
}

export function BackupScheduleFields({
  idPrefix,
  schedule,
  onScheduleChange,
  timezone,
  onTimezoneChange,
  retention,
  onRetentionChange,
}: {
  idPrefix: string;
  schedule: string;
  onScheduleChange: (cron: string) => void;
  timezone: string;
  onTimezoneChange: (tz: string) => void;
  retention: number;
  onRetentionChange: (count: number) => void;
}) {
  const t = useTranslations("backups.fields");
  const tSchedule = useTranslations("shared.schedule");
  const [pickerNow] = React.useState(() => Date.now());
  const dstGap = dstSkipWarning(schedule, timezone);
  const [draft, setDraft] = React.useState(String(retention));
  const [shown, setShown] = React.useState(retention);
  if (shown !== retention) {
    setShown(retention);
    setDraft(String(retention));
  }

  return (
    <div className="space-y-4">
      <SchedulePicker
        id={`${idPrefix}-schedule`}
        value={schedule}
        onChange={onScheduleChange}
        timezone={timezone}
        summary={false}
        omitModes={TOO_FREQUENT}
        info={t("scheduleInfo")}
        docs="backups.schedule"
        trailing={
          <div className="space-y-2">
            <FieldLabel
              htmlFor={`${idPrefix}-timezone`}
              info={t("timezoneInfo")}
              docs="backups.schedule"
            >
              {t("timezone")}
            </FieldLabel>
            <TimezonePicker
              id={`${idPrefix}-timezone`}
              value={timezone}
              onChange={onTimezoneChange}
              now={pickerNow}
            />
          </div>
        }
      />
      {dstGap && (
        <p className="text-xs text-warning">{tSchedule("dstSkip", dstGap)}</p>
      )}
      <div className="space-y-2">
        <FieldLabel
          htmlFor={`${idPrefix}-retention`}
          info={t("keepInfo")}
          docs="backups.retention"
        >
          {t("keep")}
        </FieldLabel>
        <div className="relative">
          <Input
            id={`${idPrefix}-retention`}
            type="number"
            inputMode="numeric"
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              const count = parseRetention(e.target.value);
              if (count !== null) onRetentionChange(count);
            }}
            onBlur={() => setDraft(String(retention))}
            min={1}
            max={MAX_RETENTION}
            className={cn(
              "pr-20",
              "[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
            )}
          />
          <span className="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-3 text-xs font-medium text-muted-foreground">
            {t("keepUnit", { count: retention })}
          </span>
        </div>
      </div>
    </div>
  );
}

export function browserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}
