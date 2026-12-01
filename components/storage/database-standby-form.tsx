"use client";

import * as React from "react";
import { CopyPlus } from "lucide-react";

import { Switch } from "@/components/ui/switch";
import { FeatureRow } from "@/components/apps/settings/settings-shared";
import { gqlAction } from "@/lib/graphql-client";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";
import type { DatabaseStandby } from "@/lib/data/databases/standby";

const SET = /* GraphQL */ `
  mutation ($id: String!, $enabled: Boolean!) {
    setDatabaseStandby(id: $id, enabled: $enabled) {
      id
    }
  }
`;

export function DatabaseStandbyForm({
  databaseId,
  standby,
  disabled,
}: {
  databaseId: string;
  standby: DatabaseStandby;
  disabled?: boolean;
}) {
  const draft = useSavedDraft(standby.enabled, {
    anchor: "standby",
    save: (v) => gqlAction(SET, { id: databaseId, enabled: v }),
  });
  const enabled = draft.value;

  return (
    <FeatureRow
      id="standby"
      changed={draft.dirty}
      icon={CopyPlus}
      title="Keep a standby copy"
      info="A second server runs a copy that follows every change. When this one stops, the copy takes over and about a second of writes is lost."
      docs="clusters.standby"
      description={
        standby.byCluster && !standby.unavailable
          ? `Cluster ${standby.byCluster} replicates its databases, so it keeps this copy. ${standby.note ?? ""}`.trim()
          : !enabled && standby.unavailable
            ? standby.unavailable
            : standby.note
              ? `${standby.note} ${standby.cost}`
              : standby.cost
      }
      control={
        <Switch
          checked={
            enabled || (standby.byCluster != null && !standby.unavailable)
          }
          onCheckedChange={draft.set}
          disabled={
            disabled ||
            standby.byCluster != null ||
            (!enabled && standby.unavailable != null)
          }
          aria-label="Keep a standby copy"
        />
      }
    />
  );
}
