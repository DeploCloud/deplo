"use client";

import type * as React from "react";
import { ArrowUpDown } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ListToolbar } from "@/components/shared/list-toolbar";
import type { EnvFacet, EnvFilterState, EnvSort, FilterableVar } from "./types";

export function EnvFilters<T extends FilterableVar>({
  state,
  onChange,
  facets,
  counts,
  actions,
  className,
  noun = "variables",
  keySortLabel,
}: {
  state: EnvFilterState;
  onChange: (next: EnvFilterState) => void;
  facets: EnvFacet<T>[];
  counts?: Record<string, Record<string, number>>;
  actions?: React.ReactNode;
  className?: string;
  noun?: "variables" | "credentials";
  keySortLabel?: string;
}) {
  const t = useTranslations("env.filters");
  return (
    <ListToolbar
      query={state.q}
      onQuery={(q) => onChange({ ...state, q })}
      placeholder={t("search", { noun })}
      facets={facets.map((f) => ({
        ...f,
        values: state.facets[f.id] ?? [],
        counts: counts?.[f.id],
        onChange: (values) =>
          onChange({ ...state, facets: { ...state.facets, [f.id]: values } }),
      }))}
      onClear={() => onChange({ ...state, facets: {} })}
      sort={
        <Select
          value={state.sort}
          onValueChange={(v) => onChange({ ...state, sort: v as EnvSort })}
        >
          <SelectTrigger
            className="w-[11.5rem] shrink-0"
            aria-label={t("sort", { noun })}
          >
            <span className="flex! items-center gap-2">
              <ArrowUpDown className="size-3.5 shrink-0 text-muted-foreground" />
              <SelectValue />
            </span>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="recent">{t("recent")}</SelectItem>
            <SelectItem value="oldest">{t("oldest")}</SelectItem>
            <SelectItem value="key">{keySortLabel ?? t("byKey")}</SelectItem>
          </SelectContent>
        </Select>
      }
      action={actions}
      className={className}
    />
  );
}
