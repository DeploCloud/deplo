"use client";

import * as React from "react";
import { Logs, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TeamAvatar } from "@/components/shared/user-avatar";
import { RemoveMigrationSources } from "../remove-sources";
import { StepShell } from "../step-shell";
import { reportBadges } from "../steps";
import type { RunReport } from "./session";

export function ReportBody({
  report,
  teams = null,
  uncovered,
  onAddTeam,
}: {
  report: RunReport;
  teams?:
    { name: string; avatarUrl: string | null; report: RunReport }[] | null;
  uncovered: string[];
  onAddTeam: () => void;
}) {
  const t = useTranslations("migrations.report");
  const ts = useTranslations("migrations.steps");
  return (
    <>
      <div className="flex flex-wrap justify-center gap-1.5">
        {reportBadges(ts, report).map((b) => (
          <Badge key={b.key} variant={b.variant}>
            {b.label}
          </Badge>
        ))}
      </div>
      {teams && teams.length > 1 && (
        <ul className="divide-y divide-border rounded-lg border border-border bg-background">
          {teams.map((team) => (
            <li
              key={team.name}
              className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm"
            >
              <TeamAvatar
                name={team.name}
                avatarUrl={team.avatarUrl}
                size="sm"
              />
              <span className="min-w-0 flex-1 truncate font-medium">
                {team.name}
              </span>
              <span className="text-muted-foreground">
                {reportBadges(ts, team.report)
                  .map((b) => b.label)
                  .join(", ")}
              </span>
            </li>
          ))}
        </ul>
      )}

      {uncovered.length > 0 && (
        <div className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning-wash-strong px-3 py-2 text-sm leading-relaxed">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
          <p className="min-w-0 flex-1 text-muted-foreground">
            {t("uncovered", { teams: uncovered.join(", ") })}
          </p>
          <Button variant="secondary" size="sm" onClick={onAddTeam}>
            {t("bringOver")}
          </Button>
        </div>
      )}
    </>
  );
}

export function ReportCard({
  report,
  teams,
  uncovered,
  onAddTeam,
  onShowLog,
  onContinue,
  isInstanceAdmin,
  sourcesTeamId,
}: React.ComponentProps<typeof ReportBody> & {
  onShowLog: () => void;
  onContinue: () => void;
  isInstanceAdmin: boolean;
  sourcesTeamId: string;
}) {
  const t = useTranslations("migrations.report");
  const tc = useTranslations("common");
  const { failed } = report;
  return (
    <StepShell
      hero
      title={failed ? t("failedTitle", { count: failed }) : t("title")}
      lead={failed ? t("failedLead") : t("lead")}
    >
      <ReportBody
        report={report}
        teams={teams}
        uncovered={uncovered}
        onAddTeam={onAddTeam}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="outline" onClick={onShowLog}>
          <Logs className="size-4" />
          {t("showLog")}
        </Button>
        <Button onClick={onContinue}>{tc("continue")}</Button>
      </div>

      {isInstanceAdmin && <RemoveMigrationSources teamId={sourcesTeamId} />}
    </StepShell>
  );
}
