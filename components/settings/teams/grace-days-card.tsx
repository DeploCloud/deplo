"use client";

import { CalendarClock } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  SettingCard,
  SettingItem,
} from "@/components/settings/deplo-settings-panel/setting-item";
import {
  UnitNumberInput,
  clampTo,
  emptyNumber,
} from "@/components/settings/logs-retention-card";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";
import { gqlAction } from "@/lib/graphql-client";

const clampDays = (value: string) => clampTo(0, 365, value);

export function GraceDaysCard({ days }: { days: number }) {
  const t = useTranslations("teams.lifecycle.admin.grace");
  const draft = useSavedDraft(String(days), {
    anchor: "team-closure-grace-row",
    problem: emptyNumber,
    save: (value) =>
      gqlAction(
        `mutation ($days: Int!) { setTeamClosureGraceDays(days: $days) }`,
        {
          days: clampDays(value),
        },
      ),
  });
  return (
    <SettingCard title={t("card")}>
      <SettingItem
        id="team-closure-grace-row"
        changed={draft.dirty}
        icon={CalendarClock}
        title={t("title")}
        htmlFor="team-closure-grace"
        description={t("description")}
        control={
          <UnitNumberInput
            id="team-closure-grace"
            min={0}
            max={365}
            value={draft.value}
            onChange={draft.set}
            unit={t("unit", { count: clampDays(draft.value) })}
          />
        }
      />
    </SettingCard>
  );
}
