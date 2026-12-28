"use client";

import * as React from "react";
import { Logs, Repeat } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { ConfettiBurst } from "@/components/shared/confetti-burst";
import { MigrationGraphic } from "../migration-graphic";
import { RemoveMigrationSources } from "../remove-sources";
import { StepShell } from "../step-shell";
import type { SourceKind } from "../sources";
import { ReportBody } from "./report-card";
import type { RunReport } from "./session";

const REDIRECT_MS = 3000;

export function DoneStep({
  kind,
  panelUrl,
  report,
  teams,
  uncovered,
  onAddTeam,
  isInstanceAdmin,
  sourcesTeamId,
  onShowLog,
  onAgain,
  onFinish,
}: Omit<React.ComponentProps<typeof ReportBody>, "report"> & {
  kind: SourceKind | null;
  panelUrl: string | null;
  report: RunReport | null;
  isInstanceAdmin: boolean;
  sourcesTeamId: string;
  onShowLog: (() => void) | null;
  onAgain: (() => void) | null;
  onFinish: () => void;
}) {
  const t = useTranslations("migrations.done");
  const tr = useTranslations("migrations.report");
  const failed = panelUrl ? 0 : (report?.failed ?? 0);
  React.useEffect(() => {
    if (!panelUrl) return;
    const timer = setTimeout(onFinish, REDIRECT_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panelUrl]);

  return (
    <div className="mx-auto flex w-full flex-col items-center gap-8">
      {!failed && <ConfettiBurst rain className="z-50" count={60} />}

      <MigrationGraphic
        state="done"
        kind={kind}
        className="h-auto w-full max-w-md"
      />

      <div className="relative z-10 w-full max-w-xl min-w-0">
        <StepShell
          hero
          title={
            failed
              ? tr("failedTitle", { count: failed })
              : panelUrl
                ? t("takenOverTitle")
                : t("title")
          }
          lead={
            failed
              ? tr("failedLead")
              : panelUrl
                ? t("opening", { url: panelUrl })
                : t("lead")
          }
        >
          {report && (
            <ReportBody
              report={report}
              teams={teams}
              uncovered={uncovered}
              onAddTeam={onAddTeam}
            />
          )}
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {onShowLog && (
                <Button variant="outline" onClick={onShowLog}>
                  <Logs className="size-4" />
                  {t("showLog")}
                </Button>
              )}
              {onAgain && (
                <Button variant="outline" onClick={onAgain}>
                  <Repeat className="size-4" />
                  {t("again")}
                </Button>
              )}
            </div>
            <Button onClick={onFinish}>
              {panelUrl ? t("open") : t("finish")}
            </Button>
          </div>

          {report && isInstanceAdmin && (
            <RemoveMigrationSources teamId={sourcesTeamId} />
          )}
        </StepShell>
      </div>
    </div>
  );
}
