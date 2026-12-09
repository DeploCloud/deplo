"use client";

import * as React from "react";
import { ArrowRightLeft, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";

import { ChoiceCard } from "@/components/shared/choice-card";
import { StepShell } from "./step-shell";
import { useSourceCopy, type SourceKind } from "./sources";
import type { TakeoverMode } from "./steps";

export function ChooseStep({
  kind,
  onPick,
}: {
  kind: SourceKind | null;
  onPick: (mode: TakeoverMode) => void;
}) {
  const t = useTranslations("migrations.choose");
  const panel = useSourceCopy(kind).name;
  return (
    <StepShell stagger hero title={t("title")} lead={t("lead", { panel })}>
      <div className="grid gap-3 sm:grid-cols-2">
        <ChoiceCard
          icon={Trash2}
          arrow
          title={t("clean")}
          blurb={t("cleanBlurb", { panel })}
          onSelect={() => onPick("clean")}
        />
        <ChoiceCard
          icon={ArrowRightLeft}
          arrow
          title={t("migrate")}
          blurb={t("migrateBlurb", { panel })}
          onSelect={() => onPick("migrate")}
        />
      </div>
    </StepShell>
  );
}
