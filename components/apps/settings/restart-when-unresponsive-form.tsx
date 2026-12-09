"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { HeartPulse } from "lucide-react";

import { Switch } from "@/components/ui/switch";
import { FeatureRow } from "@/components/apps/settings/settings-shared";
import { gqlAction } from "@/lib/graphql-client";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";

const SET = /* GraphQL */ `
  mutation ($id: ID!, $value: Boolean!) {
    updateAppSettings(id: $id, input: { restartWhenUnresponsive: $value }) {
      id
    }
  }
`;

export function RestartWhenUnresponsiveForm({
  appId,
  enabled: initial,
  paused,
  needsNewerAgent,
  ownCheck = false,
}: {
  appId: string;
  enabled: boolean;
  paused: boolean;
  needsNewerAgent: boolean;
  // The app has a health check of its own: that one decides, not the default.
  ownCheck?: boolean;
}) {
  const t = useTranslations("appSettings.restartUnresponsive");
  const draft = useSavedDraft(initial, {
    anchor: "restart-when-unresponsive",
    save: (value) => gqlAction(SET, { id: appId, value }),
  });
  const enabled = draft.value;

  return (
    <FeatureRow
      id="restart-when-unresponsive"
      changed={draft.dirty}
      icon={HeartPulse}
      title={t("title")}
      info={t("info")}
      docs="health.overview"
      description={t(
        needsNewerAgent
          ? "needsAgent"
          : paused
            ? "paused"
            : ownCheck
              ? "ownCheck"
              : "default",
      )}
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
