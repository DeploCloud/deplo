"use client";

import * as React from "react";
import { AppWindow, Folders, Users } from "lucide-react";
import { useTranslations } from "next-intl";
import { ChoiceCard } from "@/components/shared/choice-card";
import type { AppRef, ProjectRef, ScopeId } from "./types";

const SCOPES = [
  { id: "team", title: "thisTeam", blurb: "teamBlurb", icon: Users },
  {
    id: "projects",
    title: "projects",
    blurb: "projectsBlurb",
    icon: Folders,
  },
  {
    id: "apps",
    title: "specificApps",
    blurb: "appsBlurb",
    icon: AppWindow,
  },
] as const satisfies readonly {
  id: ScopeId;
  title: string;
  blurb: string;
  icon: React.ComponentType<{ className?: string }>;
}[];

export function ScopeStep({
  scopes,
  projects,
  apps,
  onToggle,
}: {
  scopes: ScopeId[];
  projects: ProjectRef[];
  apps: AppRef[];
  onToggle: (id: ScopeId) => void;
}) {
  const t = useTranslations("env");
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{t("wizard.scope.intro")}</p>
      <div
        role="group"
        aria-label={t("fields.sharedWith")}
        className="space-y-2"
      >
        {SCOPES.map((sc) => (
          <ChoiceCard
            multi
            key={sc.id}
            title={t(`fields.${sc.title}`)}
            blurb={t(`wizard.scope.${sc.blurb}`)}
            icon={sc.icon}
            selected={scopes.includes(sc.id)}
            disabled={
              (sc.id === "projects" && projects.length === 0) ||
              (sc.id === "apps" && apps.length === 0)
            }
            disabledNote={
              sc.id === "projects"
                ? t("wizard.scope.noProjects")
                : t("wizard.scope.noApps")
            }
            onSelect={() => onToggle(sc.id)}
          />
        ))}
      </div>
    </div>
  );
}
