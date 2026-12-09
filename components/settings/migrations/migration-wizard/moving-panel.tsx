"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { CircleStop, Loader2, Logs } from "lucide-react";
import { useTranslations } from "next-intl";

import { formatBuildDuration } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { isDriven } from "@/components/layout/migration-activity";
import { useSourceCopy, type SourceKind } from "../sources";
import { StepShell } from "../step-shell";
import type { MigrationProgress } from "../types";

export function MovingPanel({
  kind,
  progress,
  startedAt,
  heartbeatAt,
  failure,
  running,
  undoing,
  onShowLog,
  onStop,
  onBack,
  isTakeover = false,
  team = null,
}: {
  kind: SourceKind | null;
  team?: { name: string; at: number; of: number } | null;
  progress: MigrationProgress;
  startedAt: number | null;
  heartbeatAt: string | null;
  failure: string | null;
  running: boolean;
  undoing: boolean;
  onShowLog: () => void;
  onStop?: () => void;
  onBack: () => void;
  isTakeover?: boolean;
}) {
  const t = useTranslations("migrations.moving");
  const pct = progress.total === 0 ? 0 : (progress.done / progress.total) * 100;
  const now = useNow(startedAt != null || heartbeatAt != null);
  const driven = isDriven({ heartbeatAt }, now);
  const panelName = useSourceCopy(kind).mention;

  if (!running && !undoing)
    return (
      <StepShell
        hero
        title={t("failedTitle")}
        lead={failure ?? t("failedLead")}
      >
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={onBack}>
            {t("backToReview")}
          </Button>
        </div>
      </StepShell>
    );

  return (
    <StepShell
      hero
      title={
        undoing
          ? t("undoingTitle")
          : driven
            ? t("runningTitle")
            : t("waitingTitle")
      }
      lead={
        undoing
          ? t("undoingLead")
          : driven
            ? isTakeover
              ? t("runningTakeoverLead")
              : t("runningLead")
            : t("waitingLead")
      }
    >
      <div className="space-y-2 text-center">
        {team && (
          <p className="text-sm">
            <span className="font-medium">{team.name}</span>
            <span className="text-muted-foreground">
              {` · ${t("team", { at: team.at, of: team.of })}`}
            </span>
          </p>
        )}
        <div className="flex items-center gap-3">
          <Progress
            value={pct}
            className={cn(driven && "deplo-progress-working")}
          />
          {driven && (
            <Loader2 className="size-4 shrink-0 animate-spin text-primary" />
          )}
        </div>
        <p className="text-sm text-muted-foreground">
          {undoing
            ? t("removing")
            : !driven
              ? t("notStarted")
              : [
                  progress.total > 0 &&
                    t("project", {
                      at: Math.min(progress.done + 1, progress.total),
                      of: progress.total,
                    }),
                  progress.current,
                ]
                  .filter(Boolean)
                  .join(" \u00b7 ")}
        </p>
        <ElapsedLine startedAt={startedAt} progress={progress} now={now} />
      </div>

      <div
        className={cn(
          "flex flex-wrap items-center gap-2",
          onStop && !undoing ? "justify-between" : "justify-end",
        )}
      >
        {onStop && !undoing && (
          <ConfirmAction
            trigger={
              <Button variant="outline">
                <CircleStop className="size-4" />
                {t("stop")}
              </Button>
            }
            title={t("stopTitle")}
            confirmLabel={t("stopConfirm")}
            description={t.rich("stopBody", {
              strong: (c) => <strong>{c}</strong>,
            })}
            consequence={t("stopConsequence", { panel: panelName })}
            onConfirm={async () => {
              onStop();
              return { ok: true as const, data: null };
            }}
          />
        )}
        <Button variant="ghost" onClick={onShowLog}>
          <Logs className="size-4" />
          {t("showLog")}
        </Button>
      </div>
    </StepShell>
  );
}

function useNow(active: boolean): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

function ElapsedLine({
  startedAt,
  progress,
  now,
}: {
  startedAt: number | null;
  progress: MigrationProgress;
  now: number;
}) {
  const t = useTranslations("migrations.moving");
  if (startedAt == null) return null;
  const elapsed = Math.max(0, now - startedAt);
  const left =
    progress.done > 0 && progress.total > progress.done
      ? Math.round((elapsed / progress.done) * (progress.total - progress.done))
      : null;

  return (
    <p className="text-xs text-muted-foreground">
      {t("runningFor", { time: formatBuildDuration(elapsed) })}
      {left != null &&
        ` \u00b7 ${t("timeLeft", { time: formatBuildDuration(left) })}`}
    </p>
  );
}
