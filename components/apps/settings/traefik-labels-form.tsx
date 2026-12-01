"use client";

import type { TraefikLabel } from "@/lib/deploy/traefik-overrides";
import { Tags } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { InfoTip } from "@/components/ui/info-tip";
import { Textarea } from "@/components/ui/textarea";
import { gqlAction } from "@/lib/graphql-client";
import {
  ChangedDot,
  useSavedDraft,
} from "@/components/shared/save-bar/save-bar";

const SET = /* GraphQL */ `
  mutation ($id: String!, $labels: [TraefikLabelInput!]!) {
    setAppTraefikLabels(id: $id, labels: $labels) {
      id
    }
  }
`;

const lines = (text: string) => text.split("\n").filter((line) => line.trim());

export function TraefikLabelsForm({
  appId,
  labels,
}: {
  appId: string;
  labels: TraefikLabel[];
}) {
  const initial = labels.map(({ key, value }) => `${key}=${value}`).join("\n");
  const draft = useSavedDraft(initial, {
    anchor: "traefik-labels",
    problem: (text) =>
      lines(text).some((line) => !line.includes("="))
        ? "Write one key=value label per line"
        : null,
    save: (text) =>
      gqlAction(SET, {
        id: appId,
        labels: lines(text).map((line) => {
          const split = line.indexOf("=");
          return { key: line.slice(0, split), value: line.slice(split + 1) };
        }),
      }),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex w-fit items-center gap-2 text-base">
          <Tags className="size-4 text-muted-foreground" />
          <label htmlFor="traefik-labels">Traefik labels</label>
          <InfoTip
            content="Override proxy settings with one key=value per line. Complete custom routes replace automatic routes."
            docs="build.advanced"
          />
          <ChangedDot show={draft.dirty} />
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        <Textarea
          id="traefik-labels"
          value={draft.value}
          onChange={(e) => draft.set(e.target.value)}
          rows={8}
          spellCheck={false}
          className="font-mono text-xs"
          aria-invalid={draft.problem != null}
          placeholder="traefik.enable=true"
          aria-describedby="traefik-labels-warning"
        />
        <p id="traefik-labels-warning" className="text-xs text-warning">
          These labels can affect other apps on this server. Image labels stay
          blocked; previews use automatic routing.
        </p>
      </CardContent>
      {draft.problem && (
        <p className="px-6 text-xs text-destructive">{draft.problem}</p>
      )}
    </Card>
  );
}
