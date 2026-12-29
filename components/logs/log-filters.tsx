"use client";

import * as React from "react";
import { Search, SlidersHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { FacetMenu } from "@/components/env/env-filters/facet-menu";
import type { EnvFacet } from "@/components/env/env-filters/types";
import { stripAnsi } from "@/lib/logs/ansi";
import { LEVEL_MENU_CLASS } from "@/lib/logs/log-levels";
import { cn } from "@/lib/utils";
import type { LogLevel } from "@/lib/types/deployment";

export interface FilterableLogLine {
  level: LogLevel;
  text: string;
}

export interface LogFilterState {
  q: string;
  levels: string[];
}

export const EMPTY_LOG_FILTERS: LogFilterState = { q: "", levels: [] };

export const RUNTIME_LEVELS: LogLevel[] = [
  "error",
  "warn",
  "success",
  "info",
  "debug",
];

export const BUILD_LEVELS: LogLevel[] = [
  "error",
  "warn",
  "success",
  "info",
  "debug",
  "command",
];

function levelFacet(
  t: ReturnType<typeof useTranslations<"monitoring.logs">>,
  levels: LogLevel[],
): EnvFacet<FilterableLogLine> {
  return {
    id: "level",
    label: t("level"),
    allLabel: t("allLevels"),
    icon: SlidersHorizontal,
    options: levels.map((value) => ({
      value,
      label: t(`levels.${value}`),
      labelClassName: LEVEL_MENU_CLASS[value],
    })),
    match: (row, value) => row.level === value,
  };
}

function matchesQuery(text: string, needle: string): boolean {
  return (
    text.toLowerCase().includes(needle) ||
    stripAnsi(text).toLowerCase().includes(needle)
  );
}

export function useLogFilters<T extends FilterableLogLine>(
  rows: T[],
  levels: LogLevel[] = RUNTIME_LEVELS,
) {
  const t = useTranslations("monitoring.logs");
  const [state, setState] = React.useState<LogFilterState>(EMPTY_LOG_FILTERS);
  const facet = React.useMemo(() => levelFacet(t, levels), [t, levels]);

  const needle = state.q.trim().toLowerCase();
  const picked = state.levels;

  const searched = React.useMemo(
    () => (needle ? rows.filter((r) => matchesQuery(r.text, needle)) : rows),
    [rows, needle],
  );

  const shown = React.useMemo(
    () =>
      picked.length === 0
        ? searched
        : searched.filter((r) => picked.includes(r.level)),
    [searched, picked],
  );

  const counts = React.useMemo(() => {
    const out: Record<string, number> = {};
    for (const level of levels) out[level] = 0;
    for (const row of searched) {
      if (row.level in out) out[row.level]! += 1;
    }
    return out;
  }, [searched, levels]);

  return {
    state,
    setState,
    facet,
    shown,
    counts,
    filtering: needle !== "" || picked.length > 0,
    highlight: state.q.trim(),
  };
}

export function LogSearch({
  value,
  onChange,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  const t = useTranslations("monitoring.logs");
  return (
    <div className={cn("relative min-w-0 flex-1", className)}>
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t("search")}
        aria-label={t("search")}
        className="h-9 pl-9"
      />
    </div>
  );
}

export function LogLevelFilter({
  facet,
  values,
  counts,
  onChange,
  className,
}: {
  facet: EnvFacet<FilterableLogLine>;
  values: string[];
  counts?: Record<string, number>;
  onChange: (values: string[]) => void;
  className?: string;
}) {
  return (
    <div className={cn("flex w-36 shrink-0 items-center", className)}>
      <FacetMenu
        facet={facet}
        values={values}
        counts={counts}
        onChange={onChange}
      />
    </div>
  );
}
