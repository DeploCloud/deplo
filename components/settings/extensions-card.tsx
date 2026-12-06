"use client";

import { FlaskConical } from "lucide-react";

import { Switch } from "@/components/ui/switch";
import { DisabledTip } from "@/components/ui/tooltip";
import { BetaChip } from "@/components/shared/beta-chip";
import { ConfirmAction } from "@/components/shared/confirm-action";
import {
  useConfirmGate,
  useSavedDraft,
} from "@/components/shared/save-bar/save-bar";
import {
  SettingCard,
  SettingItem,
} from "@/components/settings/deplo-settings-panel/setting-item";
import { gqlAction } from "@/lib/graphql-client";
import type { ExtensionState } from "@/lib/data/extensions/settings";

// Hidden while no feature is in testing.
export function ExtensionsCard({
  extensions,
}: {
  extensions: ExtensionState[];
}) {
  if (extensions.length === 0) return null;
  return (
    <SettingCard title="Extensions">
      {extensions.map((e) => (
        <ExtensionRow key={e.key} extension={e} />
      ))}
    </SettingCard>
  );
}

function ExtensionRow({ extension: e }: { extension: ExtensionState }) {
  const confirmOff = useConfirmGate();
  const id = `extension-${e.key}`;
  const draft = useSavedDraft(e.enabled, {
    anchor: id,
    save: async (on) => {
      if (!on && e.usage && !(await confirmOff.ask())) return null;
      return gqlAction(
        /* GraphQL */ `
          mutation SetExtension($key: String!, $enabled: Boolean!) {
            setExtension(key: $key, enabled: $enabled) {
              enabled
            }
          }
        `,
        { key: e.key, enabled: on },
      );
    },
  });
  const locked = e.enabled && e.lockedOn !== null;

  return (
    <SettingItem
      id={id}
      changed={draft.dirty}
      icon={FlaskConical}
      title={e.label}
      badge={<BetaChip />}
      htmlFor={`${id}-switch`}
      description={
        <>
          {e.description}
          <span className="mt-1 block text-xs">{e.usage ?? "Not in use"}</span>
        </>
      }
      control={
        <DisabledTip content={locked && e.lockedOn}>
          <Switch
            id={`${id}-switch`}
            checked={draft.value}
            disabled={locked}
            onCheckedChange={draft.set}
          />
        </DisabledTip>
      }
    >
      <ConfirmAction
        {...confirmOff.confirmProps}
        title={`Turn off ${e.label}?`}
        description={e.usage}
        consequence={e.offConsequence}
        confirmLabel="Turn it off"
      />
    </SettingItem>
  );
}
