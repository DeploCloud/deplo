"use client";

import { FlaskConical } from "lucide-react";

import { Switch } from "@/components/ui/switch";
import { Bone } from "@/components/ui/skeleton";
import { ConfirmAction } from "@/components/shared/confirm-action";
import {
  useConfirmGate,
  useSavedDraft,
} from "@/components/shared/save-bar/save-bar";
import { SettingItem } from "@/components/settings/deplo-settings-panel/setting-item";
import { gqlAction } from "@/lib/graphql-client";

const SET = /* GraphQL */ `
  mutation SetCanaryReleases($enabled: Boolean!) {
    setCanaryReleases(enabled: $enabled) {
      canary
    }
  }
`;

const ROW = {
  icon: FlaskConical,
  title: "Canary releases",
  htmlFor: "canary-releases",
  info: "Canary versions come out before a version is marked stable. They never install automatically.",
  docs: "upgrade.canary",
} as const;

export function CanaryReleasesRowSkeleton() {
  return (
    <SettingItem
      {...ROW}
      description={<Bone>Only stable versions show up as updates.</Bone>}
      control={
        <Bone box>
          <Switch checked={false} disabled aria-hidden />
        </Bone>
      }
    />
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
    <SettingItem
      {...ROW}
      id="canary-releases-row"
      changed={draft.dirty}
      description={
        enabled
          ? "Every new version shows up as an update, before it is marked stable."
          : "Only stable versions show up as updates."
      }
      control={
        <Switch
          id="canary-releases"
          checked={draft.value}
          onCheckedChange={draft.set}
        />
      }
    >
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
    </SettingItem>
  );
}
