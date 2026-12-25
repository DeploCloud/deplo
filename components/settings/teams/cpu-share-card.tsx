"use client";

import { Cpu } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  SettingCard,
  SettingItem,
} from "@/components/settings/deplo-settings-panel/setting-item";
import {
  UnitNumberInput,
  clampTo,
} from "@/components/settings/logs-retention-card";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";
import { gqlAction } from "@/lib/graphql-client";

const clampRatio = (value: string) => clampTo(1, 32, value);

export function CpuShareCard({ ratio }: { ratio: number }) {
  const t = useTranslations("teams.lifecycle.admin.cpuShare");
  const draft = useSavedDraft(String(ratio), {
    anchor: "team-cpu-share-row",
    save: (value) =>
      gqlAction(`mutation ($r: Float!) { setQuotaCpuOvercommit(ratio: $r) }`, {
        r: clampRatio(value),
      }),
  });
  return (
    <SettingCard title={t("card")}>
      <SettingItem
        id="team-cpu-share-row"
        changed={draft.dirty}
        icon={Cpu}
        title={t("title")}
        htmlFor="team-cpu-share"
        description={t("description")}
        control={
          <UnitNumberInput
            id="team-cpu-share"
            min={1}
            max={32}
            value={draft.value}
            onChange={draft.set}
            unit={t("unit")}
          />
        }
      />
    </SettingCard>
  );
}
