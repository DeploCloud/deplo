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
import { SettingItem } from "@/components/settings/deplo-settings-panel/setting-item";
import { gqlAction } from "@/lib/graphql-client";
import type { ExtensionsState } from "@/lib/data/extensions/settings";

export function ExtensionsRow({
  extensions: { enabled, features },
}: {
  extensions: ExtensionsState;
}) {
  const confirmOff = useConfirmGate();
  const inUse = features.filter((f) => f.usage);
  const draft = useSavedDraft(enabled, {
    anchor: "extensions-row",
    save: async (on) => {
      if (!on && inUse.length > 0 && !(await confirmOff.ask())) return null;
      return gqlAction(
        /* GraphQL */ `
          mutation SetExtensions($enabled: Boolean!) {
            setExtensions(enabled: $enabled) {
              enabled
            }
          }
        `,
        { enabled: on },
      );
    },
  });
  const locked = enabled
    ? (features.find((f) => f.lockedOn)?.lockedOn ?? null)
    : null;

  return (
    <SettingItem
      id="extensions-row"
      changed={draft.dirty}
      icon={FlaskConical}
      title="Extensions"
      badge={<BetaChip />}
      htmlFor="extensions-switch"
      description={
        features.length === 0
          ? "Features still in testing, for every team. None right now."
          : "Features still in testing, for every team."
      }
      control={
        <DisabledTip content={locked}>
          <Switch
            id="extensions-switch"
            checked={draft.value}
            disabled={locked !== null}
            onCheckedChange={draft.set}
          />
        </DisabledTip>
      }
    >
      {features.length > 0 && (
        <ul className="divide-y divide-border rounded-lg border border-border text-sm">
          {features.map((f) => (
            <li key={f.key} className="px-3 py-2">
              <span className="font-medium">{f.label}</span>
              <span className="text-muted-foreground">
                {" "}
                · {f.description} {f.usage ?? "Not in use."}
              </span>
            </li>
          ))}
        </ul>
      )}
      <ConfirmAction
        {...confirmOff.confirmProps}
        title="Turn off Extensions?"
        description={inUse.map((f) => `${f.label}: ${f.usage}.`).join(" ")}
        consequence={inUse.map((f) => f.offConsequence).join(" ")}
        confirmLabel="Turn them off"
      />
    </SettingItem>
  );
}
