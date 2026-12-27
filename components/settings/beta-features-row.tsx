"use client";

import { FlaskConical } from "lucide-react";
import { useTranslations } from "next-intl";

import { Switch } from "@/components/ui/switch";
import { DisabledTip } from "@/components/ui/tooltip";
import { BetaChip } from "@/components/shared/beta-chip";
import {
  ChangedDot,
  useSavedDraft,
} from "@/components/shared/save-bar/save-bar";
import { SettingItem } from "@/components/settings/deplo-settings-panel/setting-item";
import { FieldLabel } from "@/components/ui/info-tip";
import { gqlAction } from "@/lib/graphql-client";
import type { BetaFeature } from "@/lib/data/beta-features/settings";
import type { BetaFeatureKey } from "@/lib/data/beta-features/catalog";

export function BetaFeaturesRow({ features }: { features: BetaFeature[] }) {
  const t = useTranslations("platform.betaFeatures");
  if (features.length === 0) return null;
  return (
    <SettingItem
      icon={FlaskConical}
      title={t("title")}
      badge={<BetaChip />}
      description={t("description")}
    >
      <ul className="divide-y divide-border rounded-lg border border-border">
        {features.map((f) => (
          <BetaFeatureItem key={f.key} feature={f} />
        ))}
      </ul>
    </SettingItem>
  );
}

function BetaFeatureItem({ feature: f }: { feature: BetaFeature }) {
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
    <li id={id} className="flex items-center gap-4 px-3 py-2.5">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-center gap-2">
          <FieldLabel htmlFor={`${id}-switch`}>{t(`${key}.label`)}</FieldLabel>
          {f.inUse > 0 && (
            <span className="text-xs text-muted-foreground">
              {t(`${key}.inUse`, { count: f.inUse })}
            </span>
          )}
          <ChangedDot show={draft.dirty} />
        </div>
        <p className="text-sm text-balance text-muted-foreground">
          {t(`${key}.description`)}
        </p>
      </div>
      <DisabledTip content={locked}>
        <Switch
          id={`${id}-switch`}
          checked={draft.value}
          disabled={locked !== null}
          onCheckedChange={draft.set}
        />
      </DisabledTip>
    </li>
  );
}
