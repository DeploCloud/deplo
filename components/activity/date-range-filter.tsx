"use client";

import * as React from "react";
import { CalendarDays, Check, ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import type { DateRange } from "react-day-picker";

import { Calendar } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  ACTIVITY_RANGES,
  type ActivityParams,
  type ActivityWords,
} from "@/lib/activity-filter";
import { cn } from "@/lib/utils";

function toDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function fromDay(day: string): Date | undefined {
  return day ? new Date(`${day}T00:00:00.000Z`) : undefined;
}

function summary(t: ActivityWords, params: ActivityParams): string {
  const preset = ACTIVITY_RANGES.find((r) => r.value === params.range);
  if (preset) return t("range", { days: preset.days });
  if (params.from && params.to)
    return t("dateBetween", { from: params.from, to: params.to });
  if (params.from) return t("since", { date: params.from });
  if (params.to) return t("until", { date: params.to });
  return t("allTime");
}

export function DateRangeFilter({
  params,
  onChange,
}: {
  params: ActivityParams;
  onChange: (next: Partial<ActivityParams>) => void;
}) {
  const t = useTranslations("monitoring.activity");
  const on = params.range !== "" || params.from !== "" || params.to !== "";
  const selected: DateRange | undefined =
    params.from || params.to
      ? { from: fromDay(params.from), to: fromDay(params.to) }
      : undefined;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t("filterByDate")}
          title={t("dateTitle", { summary: summary(t, params) })}
          className={cn(
            "flex h-9 min-w-0 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-transparent bg-field px-3 text-sm transition-colors max-md:h-11 max-md:text-[15px]",
            "focus:ring-2 focus:ring-ring focus:ring-offset-1 focus:ring-offset-background focus:outline-none",
            on
              ? "border-primary/60 bg-primary-wash text-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          <CalendarDays className="size-3.5 shrink-0" />
          <span className="truncate">{summary(t, params)}</span>
          <ChevronDown className="ml-auto size-4 shrink-0 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="flex max-h-(--radix-popover-content-available-height) w-auto gap-1 overflow-y-auto p-1 max-sm:flex-col"
      >
        <div className="w-40 shrink-0 space-y-0.5 border-r border-border pr-1 max-sm:w-full max-sm:border-r-0 max-sm:pe-0">
          {[
            { value: "", label: t("allTime") },
            ...ACTIVITY_RANGES.map((r) => ({
              value: r.value,
              label: t("range", { days: r.days }),
            })),
          ].map((r) => (
            <button
              key={r.value}
              type="button"
              onClick={() => onChange({ range: r.value, from: "", to: "" })}
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium hover:bg-accent"
            >
              <span className="flex size-4 shrink-0 items-center justify-center">
                {params.range === r.value && !params.from && !params.to && (
                  <Check className="size-3.5" />
                )}
              </span>
              {r.label}
            </button>
          ))}
        </div>
        <Calendar
          mode="range"
          numberOfMonths={1}
          timeZone="UTC"
          defaultMonth={selected?.from}
          selected={selected}
          disabled={{ after: new Date() }}
          onSelect={(next) =>
            onChange({
              range: "",
              from: next?.from ? toDay(next.from) : "",
              to: next?.to ? toDay(next.to) : "",
            })
          }
        />
      </PopoverContent>
    </Popover>
  );
}
