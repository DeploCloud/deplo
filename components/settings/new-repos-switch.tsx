"use client";

import * as React from "react";

import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Bone } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { gqlAction } from "@/lib/graphql-client";
import {
  ChangedDot,
  useSavedDraft,
} from "@/components/shared/save-bar/save-bar";

export function NewReposSwitch({
  enabled,
  loading = false,
}: {
  enabled: boolean;
  loading?: boolean;
}) {
  const draft = useSavedDraft(enabled, {
    anchor: "suggest-new-repos",
    save: (next) =>
      gqlAction(
        `mutation ($enabled: Boolean!) { setSuggestNewRepos(enabled: $enabled) }`,
        { enabled: next },
      ),
  });

  return (
    <Card
      id="suggest-new-repos"
      className="flex items-start justify-between gap-4 p-4"
    >
      <div className="space-y-1">
        <p className="flex items-center gap-2 text-sm font-medium">
          Suggest new repositories
          <Badge variant="muted">Only for you</Badge>
          <ChangedDot show={draft.dirty} />
        </p>
        <p className="text-xs text-muted-foreground">
          Show repositories created in the last 7 days on the Overview, ready to
          deploy.
        </p>
      </div>
      <Bone box loading={loading} className="rounded-full">
        <Switch
          checked={draft.value}
          onCheckedChange={draft.set}
          aria-label="Suggest new repositories"
        />
      </Bone>
    </Card>
  );
}
