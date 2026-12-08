"use client";

import type * as React from "react";
import { useTranslations } from "next-intl";
import {
  AppWindow,
  ArrowUpDown,
  CalendarClock,
  CircleDot,
  Server,
} from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ListToolbar } from "@/components/shared/list-toolbar";
import { AppLogo } from "@/components/shared/project-logo";
import type { DeploymentFilters } from "./use-deployment-filters";

export function DeploymentFilterBar({
  filters,
  action,
}: {
  filters: DeploymentFilters;
  action?: React.ReactNode;
}) {
  const t = useTranslations("deployments.filters");
  const ts = useTranslations("shared.status");
  const { picked, counts, applyFacet } = filters;
  return (
    <ListToolbar
      query={filters.query}
      onQuery={filters.applyQuery}
      placeholder={t("search")}
      onClear={filters.clearFacets}
      facets={[
        {
          id: "server",
          label: t("server"),
          icon: Server,
          options: filters.serverOptions.map((s) => ({
            value: s.id,
            label: s.name,
          })),
          values: picked.server,
          counts: counts.server,
          onChange: (v) => applyFacet("server", v),
          searchable: true,
        },
        {
          id: "app",
          label: t("app"),
          icon: AppWindow,
          options: filters.appOptions.map((a) => ({
            value: a.id,
            label: a.name,
            leading: <AppLogo logo={a.logo ?? null} size={16} />,
          })),
          values: picked.app,
          counts: counts.app,
          onChange: (v) => applyFacet("app", v),
          searchable: true,
        },
        {
          id: "status",
          label: t("status"),
          icon: CircleDot,
          options: filters.statusOptions.map((s) => ({
            value: s,
            label: ts(s),
          })),
          values: picked.status,
          counts: counts.status,
          onChange: (v) => applyFacet("status", v),
        },
        {
          id: "date",
          label: t("created"),
          icon: CalendarClock,
          options: filters.dateOptions,
          values: picked.date,
          counts: counts.date,
          onChange: (v) => applyFacet("date", v),
        },
      ]}
      sort={
        <Select value={filters.sortDir} onValueChange={filters.applySort}>
          <SelectTrigger className="w-[150px] shrink-0" aria-label={t("sort")}>
            <span className="flex! items-center gap-2">
              <ArrowUpDown className="size-3.5 shrink-0 text-muted-foreground" />
              <SelectValue />
            </span>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="newest">{t("newest")}</SelectItem>
            <SelectItem value="oldest">{t("oldest")}</SelectItem>
          </SelectContent>
        </Select>
      }
      action={action}
    />
  );
}
