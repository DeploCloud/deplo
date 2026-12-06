"use client";

import * as React from "react";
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
      title="Restart when it stops answering"
      info="Turn it off for an app that is meant to be slow to answer. Applies from the next deploy."
      docs="health.overview"
      description={
        needsNewerAgent
          ? "Automatic restart needs a newer server agent. Deplo updates it on its own."
          : paused
            ? "Not answering · restarts paused. It resumes after your next deploy, a manual restart, or 30 quiet minutes."
            : ownCheck
              ? "Restarts the app when it keeps failing its own health check."
              : "Restarts the app after 3 failed checks in a row. With no health check of its own, any answer on / counts."
      }
      control={
        <Switch
          checked={enabled}
          onCheckedChange={draft.set}
          aria-label="Restart when it stops answering"
        />
      }
    />
  );
}
