"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { RotateCw } from "lucide-react";

import { Switch } from "@/components/ui/switch";
import { FeatureRow } from "@/components/apps/settings/settings-shared";
import { gqlAction } from "@/lib/graphql-client";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";

const SET_APP = /* GraphQL */ `
  mutation ($id: ID!, $value: Boolean!) {
    updateAppSettings(id: $id, input: { restartLoopGuard: $value }) {
      id
    }
  }
`;

const SET_DATABASE = /* GraphQL */ `
  mutation ($id: ID!, $value: Boolean!) {
    setDatabaseRestartLoopGuard(id: $id, value: $value)
  }
`;

export function RestartLoopForm({
  targetKind,
  targetId,
  enabled: initial,
}: {
  targetKind: "app" | "database";
  targetId: string;
  enabled: boolean;
}) {
  const t = useTranslations("appSettings.restartLoop");
  const draft = useSavedDraft(initial, {
    anchor: "restart-loop",
    save: (value) =>
      gqlAction(targetKind === "app" ? SET_APP : SET_DATABASE, {
        id: targetId,
        value,
      }),
  });
  const enabled = draft.value;

  return (
    <FeatureRow
      id="restart-loop"
      changed={draft.dirty}
      icon={RotateCw}
      title={t("title")}
      info={t("info")}
      docs="logs.overview"
      description={t("description")}
      control={
        <Switch
          checked={enabled}
          onCheckedChange={draft.set}
          aria-label={t("title")}
        />
      }
    />
  );
}
