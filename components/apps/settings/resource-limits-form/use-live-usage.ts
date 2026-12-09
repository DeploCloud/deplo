"use client";

import * as React from "react";
import { usagePeak, type ResourceSize } from "@/lib/apps/resource-limits-model";
import { gqlAction } from "@/lib/graphql-client";
import { usePoll } from "@/components/shared/use-poll";

const POLL_MS = 5_000;

export interface UsageSample {
  ts: number;
  online: boolean;
  cpu: number;
  memUsed: number;
  running: number;
}

export interface LiveUsage {
  samples: UsageSample[];
  peak: ResourceSize | null;
  last: UsageSample | undefined;
  current: UsageSample | null;
}

export function useLiveUsage({
  kind,
  id,
  usage,
}: {
  kind: "app" | "database";
  id: string;
  usage: UsageSample[] | null;
}): LiveUsage {
  const [samples, setSamples] = React.useState<UsageSample[]>(() =>
    (usage ?? []).filter((s) => s.online),
  );
  const historyField =
    kind === "app" ? "appMetricsHistory" : "databaseMetricsHistory";
  const idArg = kind === "app" ? "appId" : "databaseId";
  usePoll(
    async (signal) => {
      const res = await gqlAction<Record<string, UsageSample[]>, UsageSample[]>(
        `query($id: ID!) {
           ${historyField}(${idArg}: $id) { ts online cpu memUsed running }
         }`,
        { id },
        (d) => d[historyField] ?? [],
        { signal },
      );
      if (!res.ok || !res.data?.length) return;
      setSamples(res.data.filter((s) => s.online));
    },
    POLL_MS,
    { enabled: Boolean(usage), immediate: false, key: `${kind}:${id}` },
  );

  const peak = React.useMemo(() => usagePeak(samples), [samples]);
  const last = samples[samples.length - 1];
  const current = last && last.running > 0 ? last : null;

  return { samples, peak, last, current };
}
