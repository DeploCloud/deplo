"use client";

import { useTranslations } from "next-intl";
import { ShieldCheck, Users, CircleDot } from "lucide-react";
import { teamFacetOptions } from "@/components/shared/facet-filtering";
import {
  ACCESS_VALUES,
  USER_STATUS_VALUES,
} from "@/components/settings/users/users-filter";
import { ListToolbar, type ListView } from "@/components/shared/list-toolbar";

export const FACETS = ["team", "access", "status"] as const;

export function UsersToolbar({
  query,
  onQuery,
  view,
  onView,
  teams,
  picked,
  onPick,
  accessCounts,
  statusCounts,
}: {
  query: string;
  onQuery: (v: string) => void;
  view: ListView;
  onView: (v: ListView) => void;
  teams: ReturnType<typeof teamFacetOptions>;
  picked: Record<(typeof FACETS)[number], string[]>;
  onPick: (key: (typeof FACETS)[number], values: string[]) => void;
  accessCounts?: Record<string, number>;
  statusCounts?: Record<string, number>;
}) {
  const t = useTranslations("members");
  return (
    <ListToolbar
      query={query}
      onQuery={onQuery}
      placeholder={t("users.search")}
      view={view}
      onView={onView}
      listLabel={t("tableView")}
      facets={[
        {
          id: "team",
          label: t("users.team"),
          icon: Users,
          options: teams.options,
          counts: teams.counts,
          values: picked.team,
          onChange: (v) => onPick("team", v),
          searchable: true,
        },
        {
          id: "access",
          label: t("users.access"),
          icon: ShieldCheck,
          options: ACCESS_VALUES.map((value) => ({
            value,
            label: t(`users.accessOptions.${value}`),
          })),
          counts: accessCounts,
          values: picked.access,
          onChange: (v) => onPick("access", v),
        },
        {
          id: "status",
          label: t("users.status"),
          icon: CircleDot,
          options: USER_STATUS_VALUES.map((value) => ({
            value,
            label: t(`users.statusOptions.${value}`),
          })),
          counts: statusCounts,
          values: picked.status,
          onChange: (v) => onPick("status", v),
        },
      ]}
    />
  );
}
