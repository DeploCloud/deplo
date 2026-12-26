"use client";

import * as React from "react";
import { useTranslations } from "next-intl";

import { SourceTiles } from "@/components/apps/wizard/source-tiles";
import { WizardCard } from "@/components/apps/wizard/wizard-card";
import type { DeploySource } from "@/lib/types/app";

export function SourceStep({
  meta,
  value,
  onSelect,
  templatesHref,
}: {
  meta: React.ReactNode;
  value: DeploySource | null;
  onSelect: (source: DeploySource) => void;
  templatesHref: string;
}) {
  const t = useTranslations("newApp");
  return (
    <WizardCard
      title={t("title")}
      description={t("wizard.sourceDescription")}
      meta={meta}
    >
      <SourceTiles
        value={value}
        onSelect={onSelect}
        templatesHref={templatesHref}
      />
    </WizardCard>
  );
}

export function PlacementMeta({ label }: { label: React.ReactNode }) {
  const t = useTranslations("newApp.wizard");
  return (
    <p className="text-xs text-muted-foreground">
      {t.rich("creatingIn", {
        place: () => <span className="text-foreground">{label}</span>,
      })}
    </p>
  );
}
