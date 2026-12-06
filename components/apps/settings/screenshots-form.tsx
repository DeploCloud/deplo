"use client";

import * as React from "react";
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
      title="Deployment screenshots"
      info="Taken in a private browser on the app's server. Turning it off deletes the saved ones."
      docs="deploy.screenshot"
      description="Shows a picture of the site after each deploy."
      control={
        <Switch
          checked={enabled}
          onCheckedChange={draft.set}
          aria-label="Deployment screenshots"
        />
      }
    />
  );
}
