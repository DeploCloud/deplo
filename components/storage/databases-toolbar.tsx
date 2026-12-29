"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { CircleDot, Database } from "lucide-react";
import { ListToolbar } from "@/components/shared/list-toolbar";
import type { DatabaseStatus } from "@/lib/types/database";
import { type View, ENGINE_OPTIONS } from "./databases-grid";

const STATUSES: DatabaseStatus[] = [
  "running",
  "stopped",
  "provisioning",
  "error",
];

export function DatabasesToolbar({
  query,
  onQuery,
  engines,
  onEngines,
  statuses,
  onStatuses,
  counts,
  view,
  onView,
  createButton,
}: {
  query: string;
  onQuery: (v: string) => void;
  engines: string[];
  onEngines: (v: string[]) => void;
  statuses: string[];
  onStatuses: (v: string[]) => void;
  counts?: { engine: Record<string, number>; status: Record<string, number> };
  view: View;
  onView: (v: View) => void;
  createButton?: React.ReactNode;
}) {
  const t = useTranslations("databases.grid");
  const tf = useTranslations("databases.fields");
  const ts = useTranslations("shared.status");
  return (
    <ListToolbar
      query={query}
      onQuery={onQuery}
      placeholder={t("search")}
      facets={[
        {
          id: "engine",
          label: tf("engine"),
          icon: Database,
          options: ENGINE_OPTIONS,
          values: engines,
          counts: counts?.engine,
          onChange: onEngines,
        },
        {
          id: "status",
          label: t("status"),
          icon: CircleDot,
          options: STATUSES.map((s) => ({ value: s, label: ts(s) })),
          values: statuses,
          counts: counts?.status,
          onChange: onStatuses,
        },
      ]}
      view={view}
      onView={onView}
      action={createButton}
    />
  );
}
