"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import type { TeamEnvironment } from "@/lib/data/environments";
import type { AppRef, ProjectScope, WizardRef } from "./types";
import { titleClass } from "@/components/shared/page-header";

export function Review({
  varKeys,
  secret,
  teamWide,
  projects,
  environments,
  projectScopes,
  apps,
  appIds,
}: {
  varKeys: string[];
  secret: boolean;
  teamWide: boolean;
  projects: WizardRef[];
  environments: TeamEnvironment[];
  projectScopes: Record<string, ProjectScope>;
  apps: AppRef[];
  appIds: string[];
}) {
  const t = useTranslations("env");
  const name = (list: WizardRef[], id: string) =>
    list.find((x) => x.id === id)?.name ?? id;

  const reach = (scope: ProjectScope, projectId: string) =>
    scope.mode === "all"
      ? apps.filter((a) => a.projectId === projectId).length
      : apps.filter(
          (a) =>
            a.environmentId != null && scope.envIds.includes(a.environmentId),
        ).length;

  const projectChips = Object.entries(projectScopes).map(
    ([projectId, scope]) => ({
      id: projectId,
      label:
        scope.mode === "all"
          ? t("wizard.review.projectAll", {
              name: name(projects, projectId),
              count: reach(scope, projectId),
            })
          : t("wizard.review.projectSome", {
              name: name(projects, projectId),
              environments: scope.envIds
                .map((id) => environments.find((e) => e.id === id)?.name ?? id)
                .join(", "),
              count: reach(scope, projectId),
            }),
    }),
  );
  const appChips = appIds.map((id) => ({ id, label: name(apps, id) }));
  const teamChips = teamWide
    ? [{ id: "team", label: t("wizard.review.team", { count: apps.length }) }]
    : [];

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <p className={titleClass.group}>
            {t("wizard.review.variables", { count: varKeys.length })}
          </p>
          <Badge variant="muted" className="text-[10px]">
            {secret ? t("fields.secret") : t("fields.plain")}
          </Badge>
        </div>
        <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
          {varKeys.map((k) => (
            <p key={k} className="truncate px-3 py-2 font-mono text-xs">
              {k}
            </p>
          ))}
        </div>
      </div>
      <div className="space-y-3">
        <p className={titleClass.group}>{t("wizard.review.availableTo")}</p>
        <ChipGroup title={t("fields.thisTeam")} chips={teamChips} />
        <ChipGroup title={t("fields.projects")} chips={projectChips} />
        <ChipGroup title={t("wizard.review.addedTo")} chips={appChips} />
      </div>
    </div>
  );
}

function ChipGroup({
  title,
  chips,
}: {
  title: string;
  chips: { id: string; label: string; icon?: React.ReactNode }[];
}) {
  if (chips.length === 0) return null;
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium">{title}</p>
      <div className="flex flex-wrap gap-1.5">
        {chips.map((c) => (
          <Badge
            key={c.id}
            variant="muted"
            className="gap-1.5 py-1 text-[11px] font-normal"
          >
            {c.icon}
            {c.label}
          </Badge>
        ))}
      </div>
    </div>
  );
}
