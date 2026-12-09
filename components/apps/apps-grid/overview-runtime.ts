"use client";

import * as React from "react";
import { gql } from "@/lib/graphql-client";
import { usePoll } from "@/components/shared/use-poll";
import type { AppSummary } from "@/lib/data/apps/summary";
import type {
  OverviewAppStateView,
  OverviewRuntimeView,
} from "./overview-state";

const OVERVIEW_APP_STATES_QUERY = /* GraphQL */ `
  query OverviewAppStates($appIds: [ID!]!) {
    overviewAppStates(appIds: $appIds) {
      appId
      status
      neverDeployed
      restartsPaused
      runtime {
        total
        running
        restarting
        unhealthy
        maxRestartCount
        unhealthyContainers
        unreachable
      }
    }
  }
`;

type OverviewAppStatesResponse = {
  overviewAppStates: Array<
    Omit<OverviewAppStateView, "runtime"> & {
      runtime: Omit<OverviewRuntimeView, "missing"> | null;
    }
  >;
};

const POLL_MS = 5_000;

export function useOverviewAppStates(
  services: AppSummary[],
  initial: OverviewAppStateView[] = [],
): ReadonlyMap<string, OverviewAppStateView> {
  const idKey = services.map((app) => app.id).join("\0");
  const ids = React.useMemo(() => (idKey ? idKey.split("\0") : []), [idKey]);
  const [states, setStates] = React.useState<Map<string, OverviewAppStateView>>(
    () => new Map(initial.map((s) => [s.appId, s])),
  );

  React.useEffect(() => {
    let cancelled = false;
    const visible = new Set(ids);
    const pruneTimer = setTimeout(() => {
      if (cancelled) return;
      setStates((previous) => {
        const next = new Map([...previous].filter(([id]) => visible.has(id)));
        return next.size === previous.size &&
          [...next.keys()].every((id) => previous.has(id))
          ? previous
          : next;
      });
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(pruneTimer);
    };
  }, [ids]);

  usePoll(
    async (signal) => {
      const data = await gql<OverviewAppStatesResponse>(
        OVERVIEW_APP_STATES_QUERY,
        { appIds: ids },
        signal,
      );
      setStates(
        new Map(
          data.overviewAppStates.map((state) => [
            state.appId,
            {
              ...state,
              runtime: state.runtime ? { ...state.runtime, missing: [] } : null,
            },
          ]),
        ),
      );
    },
    POLL_MS,
    { enabled: ids.length > 0, key: idKey },
  );

  return states;
}
