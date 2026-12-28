"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { StackField } from "@/components/settings/deplo-settings-panel/general-parts";
import { clampTo, emptyNumber } from "@/components/settings/unit-number-input";
import {
  ChangedDot,
  useSavedDraft,
} from "@/components/shared/save-bar/save-bar";
import type { InstanceSettings } from "@/lib/data/instance-settings/settings-store";
import type {
  NetworkLogDays,
  NetworkLogDaysChange,
} from "@/lib/data/hosting/server-setup";
import { gqlAction } from "@/lib/graphql-client";
import { useFormats } from "@/lib/i18n/format";
import type { ActionResult } from "@/lib/result";
import {
  MAX_ACTIVITY_KEEP_DAYS,
  MIN_ACTIVITY_KEEP_DAYS,
} from "@/lib/types/activity";
import {
  MAX_DEPLOYMENTS_KEPT,
  MAX_LOG_RANGE_DAYS,
  MIN_DEPLOYMENTS_KEPT,
  MIN_LOG_RANGE_DAYS,
} from "@/lib/types/deployment";

// What the server agent's setting can hold.
const MAX_NETWORK_LOG_DAYS = 2 ** 31 - 1;

const saveHistory =
  (field: "deploymentsKept" | "activityKeepDays") => (n: number) =>
    gqlAction(
      `mutation($n: Int!) {
         setHistoryRetention(${field}: $n) { ${field} }
       }`,
      { n },
    );

/** How long Deplo keeps what piles up, each number typed in place. */
export function RetentionStrip({
  settings,
  networkLogDays,
}: {
  settings: Pick<
    InstanceSettings,
    "logMaxDays" | "deploymentsKept" | "activityKeepDays"
  >;
  /** Null outside a hosting Deplo, whose servers alone keep these logs. */
  networkLogDays: NetworkLogDays | null;
}) {
  const t = useTranslations("platform.retention");
  const f = useFormats();
  const days = (count: number) => t("days", { count });

  const saveNetworkLog =
    (log: keyof NetworkLogDays) =>
    async (n: number): Promise<ActionResult<unknown>> => {
      const res = await gqlAction<{
        setNetworkLogDays: Pick<NetworkLogDaysChange, "notApplied">;
      }>(
        `mutation($days: Int!) {
           setNetworkLogDays(${log}: $days) { notApplied }
         }`,
        { days: n },
      );
      const missed = res.ok && res.data?.setNetworkLogDays.notApplied;
      if (missed && missed.length)
        toast.warning(t("notApplied", { servers: f.list(missed) }));
      return res;
    };

  return (
    <StackField
      title={t("title")}
      docs="instance.history"
      info={(
        [
          "logs",
          "deployments",
          "activity",
          ...(networkLogDays ? (["connections", "access"] as const) : []),
        ] as const
      ).map((k) => (
        <span key={k} className="block">
          <strong>{t(`${k}.title`)}</strong> {t(`${k}.info`)}
        </span>
      ))}
    >
      <div className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-px overflow-hidden rounded-lg bg-field">
        <Kept
          id="log-max-days"
          title={t("logs.title")}
          unit={days}
          saved={settings.logMaxDays}
          min={MIN_LOG_RANGE_DAYS}
          max={MAX_LOG_RANGE_DAYS}
          save={(n) =>
            gqlAction(
              `mutation($days: Int!) { setLogMaxDays(days: $days) { logMaxDays } }`,
              { days: n },
            )
          }
        />
        <Kept
          id="deployments-kept"
          title={t("deployments.title")}
          unit={() => t("perApp")}
          saved={settings.deploymentsKept}
          min={MIN_DEPLOYMENTS_KEPT}
          max={MAX_DEPLOYMENTS_KEPT}
          save={saveHistory("deploymentsKept")}
        />
        <Kept
          id="activity-kept"
          title={t("activity.title")}
          unit={days}
          saved={settings.activityKeepDays}
          min={MIN_ACTIVITY_KEEP_DAYS}
          max={MAX_ACTIVITY_KEEP_DAYS}
          save={saveHistory("activityKeepDays")}
        />
        {networkLogDays &&
          (["connections", "access"] as const).map((log) => (
            <Kept
              key={log}
              id={`${log}-log-days`}
              title={t(`${log}.title`)}
              unit={days}
              saved={networkLogDays[log]}
              min={1}
              max={MAX_NETWORK_LOG_DAYS}
              save={saveNetworkLog(log)}
            />
          ))}
      </div>
    </StackField>
  );
}

function Kept({
  id,
  title,
  unit,
  saved,
  min,
  max,
  save,
}: {
  id: string;
  title: string;
  unit: (value: number) => string;
  saved: number;
  min: number;
  max: number;
  save: (value: number) => Promise<ActionResult<unknown>>;
}) {
  const clamp = (value: string) => clampTo(min, max, value);
  const draft = useSavedDraft(String(saved), {
    anchor: `${id}-row`,
    problem: emptyNumber,
    save: (value) => save(clamp(value)),
  });
  return (
    // The whole cell is the label, so a click anywhere in it lands in the number.
    <label
      id={`${id}-row`}
      htmlFor={id}
      className="block min-w-0 cursor-text scroll-mt-20 bg-field px-4 py-3.5 -outline-offset-2 has-focus-visible:outline-2 has-focus-visible:outline-ring sm:px-5"
    >
      <span className="flex items-baseline gap-1.5">
        <input
          id={id}
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          value={draft.value}
          onChange={(e) => draft.set(e.target.value)}
          style={{ width: `${Math.max(draft.value.length, 1)}ch` }}
          className="max-w-full [appearance:textfield] bg-transparent text-2xl font-semibold tabular-nums outline-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        />
        <span className="truncate text-xs text-muted-foreground">
          {unit(clamp(draft.value))}
        </span>
      </span>
      <span className="mt-1 flex items-center gap-2 text-sm text-muted-foreground">
        {title}
        <ChangedDot show={draft.dirty} />
      </span>
    </label>
  );
}
