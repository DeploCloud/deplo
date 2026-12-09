"use client";

import * as React from "react";
import { useFormatter, useTranslations } from "next-intl";

import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { FieldLabel } from "@/components/ui/info-tip";
import type { DocsTopic } from "@/lib/docs";
import { SimpleTooltip } from "@/components/ui/tooltip";
import {
  DEFAULT_PARTS,
  MAX_MONTH_DAY,
  SCHEDULE_OPTIONS,
  WEEKDAYS,
  cronFromParts,
  describeCron,
  isValidSchedule,
  partsFromCron,
  type ScheduleMode,
  type ScheduleParts,
} from "@/lib/schedule";
import { nextCronRunInZone } from "@/lib/crons/cron-tz";
import { useHydrated } from "@/components/shared/use-hydrated";

const pad = (n: number) => String(n).padStart(2, "0");

const GROUPS = [...new Set(SCHEDULE_OPTIONS.map((o) => o.group))];

export function SchedulePicker({
  value,
  onChange,
  trailing,
  disabled,
  id = "schedule",
  label,
  info,
  docs,
  timezone = "UTC",
  summary = true,
  omitModes,
}: {
  value: string;
  onChange: (cron: string) => void;
  trailing?: React.ReactNode;
  disabled?: boolean;
  id?: string;
  label?: React.ReactNode;
  info?: React.ReactNode;
  docs?: DocsTopic;
  timezone?: string;
  summary?: boolean;
  omitModes?: readonly ScheduleMode[];
}) {
  const t = useTranslations("shared.schedule");
  const tc = useTranslations("common");
  const format = useFormatter();
  const [parts, setParts] = React.useState<ScheduleParts>(
    () => partsFromCron(value) ?? DEFAULT_PARTS,
  );
  const [custom, setCustom] = React.useState(
    () => partsFromCron(value) === null,
  );

  const mode: ScheduleMode = custom ? "custom" : parts.mode;
  const options = omitModes?.length
    ? SCHEDULE_OPTIONS.filter((o) => !omitModes.includes(o.mode))
    : SCHEDULE_OPTIONS;
  const groups = GROUPS.filter((g) => options.some((o) => o.group === g));
  const valid = isValidSchedule(value);
  const description = describeCron(value, t, { timeZone: timezone });

  const hydrated = useHydrated();
  const nextRun = hydrated
    ? nextCronRunInZone(value, new Date(), timezone)
    : null;

  function apply(next: ScheduleParts) {
    setParts(next);
    onChange(cronFromParts(next));
  }

  function pickMode(next: string) {
    if (next === "custom") {
      setCustom(true);
      return;
    }
    setCustom(false);
    apply({ ...parts, mode: next as ScheduleMode });
  }

  function pickTime(time: string) {
    const [h, m] = time.split(":");
    const hour = Number(h);
    const minute = Number(m);
    if (!Number.isInteger(hour) || !Number.isInteger(minute)) return;
    apply({ ...parts, hour, minute });
  }

  const needsTime = mode === "daily" || mode === "weekly" || mode === "monthly";

  const dayField =
    mode === "weekly" ? (
      <div className="space-y-2">
        <FieldLabel htmlFor={`${id}-weekday`} info={t("dayInfo")}>
          {t("day")}
        </FieldLabel>
        <Select
          value={String(parts.weekday)}
          onValueChange={(v) => apply({ ...parts, weekday: Number(v) })}
          disabled={disabled}
        >
          <SelectTrigger id={`${id}-weekday`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {WEEKDAYS.map((day, i) => (
              <SelectItem key={day} value={String(i)}>
                {t(`weekdays.${day}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    ) : mode === "monthly" ? (
      <div className="space-y-2">
        <FieldLabel
          htmlFor={`${id}-day`}
          info={t("dayOfMonthInfo", { max: MAX_MONTH_DAY })}
        >
          {t("dayOfMonth")}
        </FieldLabel>
        <Select
          value={String(parts.day)}
          onValueChange={(v) => apply({ ...parts, day: Number(v) })}
          disabled={disabled}
        >
          <SelectTrigger id={`${id}-day`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Array.from({ length: MAX_MONTH_DAY }, (_, i) => i + 1).map((d) => (
              <SelectItem key={d} value={String(d)}>
                {d}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    ) : null;

  return (
    <div className="grid gap-4">
      <div className={dayField ? "grid gap-4 sm:grid-cols-2" : "grid gap-4"}>
        <div className="space-y-2">
          <FieldLabel htmlFor={id} info={info ?? t("info")} docs={docs}>
            {label ?? t("label")}
          </FieldLabel>
          <Select value={mode} onValueChange={pickMode} disabled={disabled}>
            <SelectTrigger id={id}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {groups.map((group) => (
                <SelectGroup key={group}>
                  <SelectLabel>{t(`groups.${group}`)}</SelectLabel>
                  {options
                    .filter((o) => o.group === group)
                    .map((o) => (
                      <SelectItem key={o.mode} value={o.mode}>
                        {t(`modes.${o.key}`)}
                      </SelectItem>
                    ))}
                </SelectGroup>
              ))}
              <SelectSeparator />
              <SelectGroup>
                <SelectLabel>{tc("advanced")}</SelectLabel>
                <SelectItem value="custom">{t("custom")}</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
          {custom && (
            <Input
              aria-label={t("cronLabel")}
              value={value}
              onChange={(e) => onChange(e.target.value)}
              className="font-mono text-xs"
              placeholder="0 3 * * *"
              autoComplete="off"
              spellCheck={false}
              disabled={disabled}
            />
          )}
        </div>
        {dayField}
      </div>

      <div className="space-y-2">
        {(needsTime || trailing) && (
          <div className="grid gap-4 sm:grid-cols-2">
            {needsTime && (
              <div className="space-y-2">
                <FieldLabel
                  htmlFor={`${id}-time`}
                  info={t("timeInfo", { timezone })}
                >
                  {t("time", { timezone })}
                </FieldLabel>
                <Input
                  id={`${id}-time`}
                  type="time"
                  step={60}
                  value={`${pad(parts.hour)}:${pad(parts.minute)}`}
                  onChange={(e) => pickTime(e.target.value)}
                  disabled={disabled}
                />
              </div>
            )}
            {trailing}
          </div>
        )}

        {valid ? (
          summary && (
            <p className="text-xs text-muted-foreground">
              {description ?? t("customSchedule")}
              {nextRun && (
                <>
                  {" "}
                  {t.rich("nextRun", {
                    when: format.dateTime(nextRun, {
                      weekday: "short",
                      day: "numeric",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                    }),
                    at: (c) => <span className="text-foreground">{c}</span>,
                  })}
                </>
              )}
            </p>
          )
        ) : (
          <p className="text-xs text-destructive">{t("invalid")}</p>
        )}
      </div>
    </div>
  );
}

export function ScheduleLabel({
  cron,
  timezone = "UTC",
}: {
  cron: string;
  timezone?: string;
}) {
  const t = useTranslations("shared.schedule");
  const compact = describeCron(cron, t, {
    compact: true,
    timeZone: timezone,
  });
  if (!compact) return <code className="font-mono text-xs">{cron}</code>;
  return (
    <SimpleTooltip content={<code className="font-mono">{cron}</code>}>
      <span className="text-xs">{compact}</span>
    </SimpleTooltip>
  );
}
