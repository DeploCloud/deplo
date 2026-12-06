"use client";

import * as React from "react";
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
      title="Keep each visitor on the same replica"
      info="For an app that remembers a visitor in its own memory. Uses a cookie."
      docs="deploy.replicas"
      description="Applies from the next deploy."
      control={
        <Switch
          checked={enabled}
          onCheckedChange={draft.set}
          aria-label="Keep each visitor on the same replica"
        />
      }
    />
  );
}
