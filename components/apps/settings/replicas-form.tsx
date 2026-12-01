"use client";

import * as React from "react";
import { Layers } from "lucide-react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { FeatureRow } from "@/components/apps/settings/settings-shared";
import { gqlAction } from "@/lib/graphql-client";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";
import { MAX_REPLICAS, REPLICAS_AGENT_MESSAGE } from "@/lib/deploy/replicas";

const SET = /* GraphQL */ `
  mutation ($id: String!, $value: Int!) {
    setAppReplicas(id: $id, value: $value) {
      id
    }
  }
`;

const COUNTS = Array.from({ length: MAX_REPLICAS }, (_, i) => i + 1);

// The count applies from the next deploy: never "running 3" while 1 runs.
export const replicasSaved = (n: number) =>
  `${n === 1 ? "1 replica" : `${n} replicas`} from the next deploy`;

export const REPLICAS_MEMORY_NOTE =
  "A deploy briefly uses twice the memory while the new replicas start.";

export function ReplicasForm({
  appId,
  replicas: initial,
  refusal,
  agentTooOld,
  spread = null,
  waiting = null,
}: {
  appId: string;
  replicas: number;
  // Why more than one replica is refused for this app right now, or null.
  refusal: string | null;
  agentTooOld: boolean;
  // On a cluster: how its replicas are laid out over the servers, and the count while some wait for room.
  spread?: string | null;
  waiting?: string | null;
}) {
  const draft = useSavedDraft(initial, {
    anchor: "replicas",
    save: (value) => gqlAction(SET, { id: appId, value }),
  });
  const replicas = draft.value;

  const blocked = refusal ?? (agentTooOld ? REPLICAS_AGENT_MESSAGE : null);

  return (
    <FeatureRow
      id="replicas"
      changed={draft.dirty}
      icon={Layers}
      title="Replicas"
      info={
        spread
          ? "Copies of the app, with visitors shared between them."
          : "Copies of the app on this server, with visitors shared between them."
      }
      docs={spread ? "clusters.replicas" : "deploy.replicas"}
      description={
        blocked ??
        (draft.dirty ? replicasSaved(replicas) : null) ??
        ([waiting, spread].filter(Boolean).join(". ") || REPLICAS_MEMORY_NOTE)
      }
      control={
        <Select
          value={String(replicas)}
          onValueChange={(v) => draft.set(Number(v))}
          disabled={blocked != null && draft.saved === 1}
        >
          <SelectTrigger className="w-24" aria-label="Replicas">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {COUNTS.map((n) => (
              <SelectItem
                key={n}
                value={String(n)}
                disabled={blocked != null && n > 1}
              >
                {n}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
    />
  );
}
