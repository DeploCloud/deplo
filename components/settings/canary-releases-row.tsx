"use client";

import { FlaskConical } from "lucide-react";

import { InfoTip } from "@/components/ui/info-tip";
import { Switch } from "@/components/ui/switch";
import { Bone } from "@/components/ui/skeleton";
import { ConfirmAction } from "@/components/shared/confirm-action";
import {
  ChangedDot,
  useConfirmGate,
  useSavedDraft,
} from "@/components/shared/save-bar/save-bar";
import { UPDATE_ROW } from "@/components/settings/auto-update-row";
import { gqlAction } from "@/lib/graphql-client";

const SET = /* GraphQL */ `
  mutation SetCanaryReleases($enabled: Boolean!) {
    setCanaryReleases(enabled: $enabled) {
      canary
    }
  }
`;

function RowTitle() {
  return (
    <p className="flex items-center gap-1.5 text-sm font-medium">
      <FlaskConical className="size-4 shrink-0 text-muted-foreground" />
      <label htmlFor="canary-releases">Canary releases</label>
      <InfoTip
        content="Canary versions come out before a version is marked stable. They never install automatically."
        docs="upgrade.canary"
      />
    </p>
  );
}

export function CanaryReleasesRowSkeleton() {
  return (
    <div className={UPDATE_ROW}>
      <div className="min-w-0 flex-1">
        <RowTitle />
        <p className="mt-1 text-sm text-muted-foreground">
          <Bone>Only stable versions show up as updates.</Bone>
        </p>
      </div>
      <Bone box>
        <Switch checked={false} disabled aria-hidden />
      </Bone>
    </div>
  );
}

export function CanaryReleasesRow({
  enabled,
  onChanged,
}: {
  enabled: boolean;
  onChanged: () => Promise<void> | void;
}) {
  const confirmOn = useConfirmGate();
  const draft = useSavedDraft(enabled, {
    anchor: "canary-releases-row",
    save: async (on) => {
      if (on && !(await confirmOn.ask())) return null;
      const res = await gqlAction(SET, { enabled: on });
      if (res.ok) await onChanged();
      return res;
    },
  });

  return (
    <div id="canary-releases-row" className={UPDATE_ROW}>
      <div className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <RowTitle />
          <ChangedDot show={draft.dirty} />
        </span>
        <p className="mt-1 text-sm text-muted-foreground">
          {enabled
            ? "Every new version shows up as an update, before it is marked stable."
            : "Only stable versions show up as updates."}
        </p>
      </div>
      <Switch
        id="canary-releases"
        checked={draft.value}
        onCheckedChange={draft.set}
      />
      <ConfirmAction
        {...confirmOn.confirmProps}
        title="Turn on canary releases?"
        description={
          <>
            From now on, <strong>every new version of Deplo</strong> shows up as
            an update, before it is marked stable.
          </>
        }
        consequence="Canary versions can be unstable and break the panel or a server's agent. Not recommended for production."
        confirmLabel="Turn on canary releases"
      />
    </div>
  );
}
