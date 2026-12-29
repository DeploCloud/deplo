"use client";

import { useTranslations } from "next-intl";

import { Switch } from "@/components/ui/switch";
import { DisabledTip } from "@/components/ui/tooltip";
import { BetaChip } from "@/components/shared/beta-chip";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";
import { ToggleRow } from "@/components/settings/deplo-settings-panel/general-parts";
import { gqlAction } from "@/lib/graphql-client";
import type { BetaFeature } from "@/lib/data/beta-features/settings";
import type { BetaFeatureKey } from "@/lib/data/beta-features/catalog";

export function BetaFeatureToggles({ features }: { features: BetaFeature[] }) {
  return features.map((f) => <BetaFeatureToggle key={f.key} feature={f} />);
}

function BetaFeatureToggle({ feature: f }: { feature: BetaFeature }) {
  const t = useTranslations("platform.betaFeatures.features");
  const key = f.key as BetaFeatureKey;
  const id = `beta-feature-${key}`;
  const draft = useSavedDraft(f.enabled, {
    anchor: id,
    save: (enabled) =>
      gqlAction(
        /* GraphQL */ `
          mutation SetBetaFeature($key: String!, $enabled: Boolean!) {
            setBetaFeature(key: $key, enabled: $enabled) {
              enabled
            }
          }
        `,
        { key, enabled },
      ),
  });
  const locked = f.enabled ? f.lockedOn : null;
  return (
    <ToggleRow
      id={id}
      changed={draft.dirty}
      title={t(`${key}.label`)}
      badge={<BetaChip />}
      htmlFor={`${id}-switch`}
      info={t(`${key}.description`)}
      control={
        <DisabledTip content={locked}>
          <Switch
            id={`${id}-switch`}
            checked={draft.value}
            disabled={locked !== null}
            onCheckedChange={draft.set}
          />
        </DisabledTip>
      }
    />
  );
}
