"use client";

import { Eye, Waypoints } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { SettingItem } from "@/components/settings/deplo-settings-panel/setting-item";
import {
  clampTo,
  emptyNumber,
  UnitNumberInput,
} from "@/components/settings/logs-retention-card";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";
import type {
  NetworkLogDays,
  NetworkLogDaysChange,
} from "@/lib/data/hosting/server-setup";
import { gqlAction } from "@/lib/graphql-client";
import { useFormats } from "@/lib/i18n/format";

// What the server agent's setting can hold.
const MAX_DAYS = 2 ** 31 - 1;
const wholeDays = (value: string) => clampTo(1, MAX_DAYS, value);

const ROWS = [
  { log: "connections", icon: Waypoints },
  { log: "access", icon: Eye },
] as const;

/** Hosting only: how long every server keeps its connections and visits logs. */
export function NetworkLogDaysRows({ days }: { days: NetworkLogDays }) {
  return ROWS.map((row) => (
    <NetworkLogDaysRow key={row.log} {...row} saved={days[row.log]} />
  ));
}

function NetworkLogDaysRow({
  log,
  icon,
  saved,
}: (typeof ROWS)[number] & { saved: number }) {
  const t = useTranslations("platform.networkLogs");
  const tl = useTranslations("platform.logs");
  const f = useFormats();
  const id = `${log}-log-days`;
  const draft = useSavedDraft(String(saved), {
    anchor: `${id}-row`,
    problem: emptyNumber,
    save: async (value) => {
      const res = await gqlAction<{
        setNetworkLogDays: Pick<NetworkLogDaysChange, "notApplied">;
      }>(
        `mutation($days: Int!) {
           setNetworkLogDays(${log}: $days) { notApplied }
         }`,
        { days: wholeDays(value) },
      );
      const missed = res.ok && res.data?.setNetworkLogDays.notApplied;
      if (missed && missed.length)
        toast.warning(t("notApplied", { servers: f.list(missed) }));
      return res;
    },
  });
  return (
    <SettingItem
      id={`${id}-row`}
      changed={draft.dirty}
      icon={icon}
      title={t(`${log}.title`)}
      htmlFor={id}
      info={t("info")}
      description={t(`${log}.description`)}
      control={
        <UnitNumberInput
          id={id}
          min={1}
          max={MAX_DAYS}
          value={draft.value}
          onChange={draft.set}
          unit={tl("unit", { count: wholeDays(draft.value) })}
        />
      }
    />
  );
}
