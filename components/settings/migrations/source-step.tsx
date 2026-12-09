"use client";

import { ArrowDownToLine, ArrowUpFromLine, Truck, Users } from "lucide-react";
import { useTranslations } from "next-intl";

import Link from "@/components/ui/link";
import { Button } from "@/components/ui/button";
import { ChoiceCard } from "@/components/shared/choice-card";
import { MoveOutCard } from "@/components/deplo-move/move-out-card";
import type { SourceMoveStatus } from "@/lib/data/deplo-move/source";
import { SourceMark } from "./sources";
import { StepShell } from "./step-shell";

export type SourcePick = "panel" | "deplo-teams" | "deplo-move";
export type SourceView = "sources" | "direction" | "deplo" | "out";

export interface MoveContext {
  // This Deplo leaving: its move code and progress.
  source: SourceMoveStatus | null;
  // A move into this Deplo that has already started.
  activeTargetId: string | null;
  readiness: { ready: boolean; reason: string | null };
  // Opened from an old "Move Deplo" link.
  openOutbound: boolean;
}

function DeploIcon({ className }: { className?: string }) {
  return <SourceMark kind="deplo" className={className} />;
}

function PanelIcon({ className }: { className?: string }) {
  return <SourceMark kind="panel" className={className} />;
}

export function SourceStep({
  move,
  view,
  onViewChange,
  onPick,
}: {
  move: MoveContext;
  view: SourceView;
  onViewChange: (view: SourceView) => void;
  onPick: (pick: SourcePick) => void;
}) {
  const t = useTranslations("migrations.sourceStep");
  const tc = useTranslations("common");
  const incoming = move.activeTargetId !== null;
  const back = (
    <Button
      type="button"
      variant="outline"
      className="justify-self-start"
      onClick={() =>
        onViewChange(view === "direction" ? "sources" : "direction")
      }
    >
      {tc("back")}
    </Button>
  );

  if (view === "direction")
    return (
      <StepShell hero title={t("direction.title")} lead={t("direction.lead")}>
        <div className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <ChoiceCard
              icon={ArrowUpFromLine}
              arrow
              title={t("out.title")}
              blurb={t("direction.outBlurb")}
              disabled={incoming}
              onSelect={() => onViewChange("out")}
            />
            <ChoiceCard
              icon={ArrowDownToLine}
              arrow
              title={t("direction.in")}
              blurb={t("direction.inBlurb")}
              disabled={incoming}
              onSelect={() => onViewChange("deplo")}
            />
          </div>
          {back}
        </div>
      </StepShell>
    );

  if (view === "out")
    return (
      <StepShell
        hero
        title={t("out.title")}
        lead={t("out.lead")}
        docs="deplo.move"
      >
        <div className="grid gap-4">
          <MoveOutCard initial={move.source} incoming={incoming} />
          {back}
        </div>
      </StepShell>
    );

  if (view === "deplo")
    return (
      <StepShell hero title={t("deplo.title")} lead={t("deplo.lead")}>
        <div className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <ChoiceCard
              icon={Truck}
              arrow
              title={t("deplo.everything")}
              blurb={t("deplo.everythingBlurb")}
              disabled={incoming || !move.readiness.ready}
              disabledNote={move.readiness.reason ?? undefined}
              onSelect={() => onPick("deplo-move")}
            />
            <ChoiceCard
              icon={Users}
              arrow
              title={t("deplo.some")}
              blurb={t("deplo.someBlurb")}
              disabled={incoming}
              onSelect={() => onPick("deplo-teams")}
            />
          </div>
          {back}
        </div>
      </StepShell>
    );

  return (
    <StepShell hero title={t("title")} lead={t("lead")}>
      <div className="grid gap-4">
        {incoming && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface p-3">
            <p className="text-sm">{t("incoming")}</p>
            <Button size="sm" asChild>
              <Link href={`/moving/${move.activeTargetId}`}>
                {t("showProgress")}
              </Link>
            </Button>
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <ChoiceCard
            icon={DeploIcon}
            arrow
            title={t("between")}
            blurb={t("betweenBlurb")}
            disabled={incoming}
            onSelect={() => onViewChange("direction")}
          />
          <ChoiceCard
            icon={PanelIcon}
            arrow
            title={t("panels")}
            blurb={t("panelsBlurb")}
            disabled={incoming}
            onSelect={() => onPick("panel")}
          />
        </div>
      </div>
    </StepShell>
  );
}
