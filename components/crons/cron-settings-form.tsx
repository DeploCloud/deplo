"use client";

import * as React from "react";
import { Timer } from "lucide-react";
import { useTranslations } from "next-intl";

import { FeatureRow } from "@/components/apps/settings/settings-shared";
import { Switch } from "@/components/ui/switch";
import { gqlAction } from "@/lib/graphql-client";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";

const SET_ENABLED = /* GraphQL */ `
  mutation ($targetKind: WorkloadKind!, $targetId: ID!, $enabled: Boolean!) {
    setCronEnabled(
      targetKind: $targetKind
      targetId: $targetId
      enabled: $enabled
    )
  }
`;

export function CronSettingsForm({
  targetKind,
  targetId,
  enabled: initial,
  jobCount,
}: {
  targetKind: "app" | "database";
  targetId: string;
  enabled: boolean;
  jobCount: number;
}) {
  const t = useTranslations("crons");
  const draft = useSavedDraft(initial, {
    anchor: "cron-jobs",
    save: (value) =>
      gqlAction(SET_ENABLED, { targetKind, targetId, enabled: value }),
  });
  const enabled = draft.value;

  return (
    <FeatureRow
      id="cron-jobs"
      changed={draft.dirty}
      icon={Timer}
      title={t("title")}
      description={t("settings.description", { kind: targetKind })}
      control={
        <Switch
          checked={enabled}
          onCheckedChange={draft.set}
          aria-label={t("title")}
        />
      }
    >
      {!enabled && jobCount > 0 && (
        <p className="mt-2 text-xs text-muted-foreground">
          {t("settings.kept", { count: jobCount })}
        </p>
      )}
    </FeatureRow>
  );
}
