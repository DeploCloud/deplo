"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Camera } from "lucide-react";

import { Switch } from "@/components/ui/switch";
import { FeatureRow } from "@/components/apps/settings/settings-shared";
import { gqlAction } from "@/lib/graphql-client";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";

const SET = /* GraphQL */ `
  mutation ($id: ID!, $value: Boolean!) {
    updateAppSettings(id: $id, input: { screenshots: $value }) {
      id
    }
  }
`;

export function ScreenshotsForm({
  appId,
  enabled: initial,
}: {
  appId: string;
  enabled: boolean;
}) {
  const t = useTranslations("appSettings.screenshots");
  const draft = useSavedDraft(initial, {
    anchor: "screenshots",
    save: (value) => gqlAction(SET, { id: appId, value }),
  });
  const enabled = draft.value;

  return (
    <FeatureRow
      id="screenshots"
      changed={draft.dirty}
      icon={Camera}
      title={t("title")}
      info={t("info")}
      docs="deploy.screenshot"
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
