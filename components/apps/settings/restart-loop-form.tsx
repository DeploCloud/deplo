"use client";

import * as React from "react";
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
      title="Restart loop protection"
      info="A container that crashes and restarts forever burns the server's CPU and fills its disk with logs."
      docs="logs.overview"
      description="Stops the container after 10 restarts in 30 minutes."
      control={
        <Switch
          checked={enabled}
          onCheckedChange={draft.set}
          aria-label="Restart loop protection"
        />
      }
    />
  );
}
