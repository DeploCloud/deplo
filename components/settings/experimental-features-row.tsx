"use client";

import { FlaskConical } from "lucide-react";
import { useTranslations } from "next-intl";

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
import type { ExperimentalFeaturesState } from "@/lib/data/experimental-features/settings";

export function ExperimentalFeaturesRow({
  experimentalFeatures: { enabled, features },
}: {
  experimentalFeatures: ExperimentalFeaturesState;
}) {
  const t = useTranslations("platform.experiments");
  const confirmOff = useConfirmGate();
  const inUse = features.filter((f) => f.usage);
  const draft = useSavedDraft(enabled, {
    anchor: "experimental-features-row",
    save: async (on) => {
      if (!on && inUse.length > 0 && !(await confirmOff.ask())) return null;
      return gqlAction(
        /* GraphQL */ `
          mutation SetExperimentalFeatures($enabled: Boolean!) {
            setExperimentalFeatures(enabled: $enabled) {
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
      id="experimental-features-row"
      changed={draft.dirty}
      icon={FlaskConical}
      title={t("title")}
      badge={<BetaChip />}
      htmlFor="experimental-features-switch"
      description={
        features.length === 0 ? t("descriptionNone") : t("description")
      }
      control={
        <DisabledTip content={locked}>
          <Switch
            id="experimental-features-switch"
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
                · {f.description} {f.usage ?? t("notInUse")}
              </span>
            </li>
          ))}
        </ul>
      )}
      <ConfirmAction
        {...confirmOff.confirmProps}
        title={t("confirmTitle")}
        description={inUse
          .map((f) => t("inUse", { label: f.label, usage: String(f.usage) }))
          .join(" ")}
        consequence={inUse.map((f) => f.offConsequence).join(" ")}
        confirmLabel={t("confirm")}
      />
    </SettingItem>
  );
}
