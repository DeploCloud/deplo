"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { UserRoundCheck } from "lucide-react";

import { Switch } from "@/components/ui/switch";
import { FeatureRow } from "@/components/apps/settings/settings-shared";
import { gqlAction } from "@/lib/graphql-client";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";

const SET = /* GraphQL */ `
  mutation ($id: ID!, $value: Boolean!) {
    updateAppSettings(id: $id, input: { stickySessions: $value }) {
      id
    }
  }
`;

export function StickySessionsForm({
  appId,
  enabled: initial,
}: {
  appId: string;
  enabled: boolean;
}) {
  const t = useTranslations("appSettings.sticky");
  const draft = useSavedDraft(initial, {
    anchor: "sticky-sessions",
    save: (value) => gqlAction(SET, { id: appId, value }),
  });
  const enabled = draft.value;

  return (
    <FeatureRow
      id="sticky-sessions"
      changed={draft.dirty}
      icon={UserRoundCheck}
      title={t("title")}
      info={t("info")}
      docs="deploy.replicas"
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
