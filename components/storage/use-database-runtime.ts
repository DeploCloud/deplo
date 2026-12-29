"use client";

import * as React from "react";
import { gql } from "@/lib/graphql-client";
import { sharedPoll } from "@/components/shared/shared-poll";
import { usePoll } from "@/components/shared/use-poll";
import type { RuntimeSnapshot } from "@/lib/apps/display-status";
import type { RuntimeContainerView } from "@/components/apps/use-app-runtime";

const DATABASE_RUNTIME_QUERY = /* GraphQL */ `
  query DatabaseRuntime($databaseId: ID!) {
    databaseRuntime(databaseId: $databaseId) {
      total
      running
      restarting
      unhealthy
      missing
      unreachable
      containers {
        name
        service
        state
        health
        restartCount
        startedAtUnix
        running
        exposed
      }
    }
  }
`;

const OVERVIEW_DATABASE_STATES_QUERY = /* GraphQL */ `
  query OverviewDatabaseStates($databaseIds: [ID!]!) {
    overviewDatabaseStates(databaseIds: $databaseIds) {
      databaseId
      runtime {
        total
        running
        restarting
        unhealthy
        maxRestartCount
        unreachable
      }
    }
  }
`;

export interface DatabaseRuntimeView extends RuntimeSnapshot {
  containers: RuntimeContainerView[];
  /** Set by the list's read, which carries no containers. */
  maxRestartCount?: number;
}

type ListResponse = {
  overviewDatabaseStates: {
    databaseId: string;
    runtime: Omit<DatabaseRuntimeView, "missing" | "containers"> | null;
  }[];
};

type Response = { databaseRuntime: DatabaseRuntimeView | null };

const DEFAULT_POLL_MS = 5_000;
const LIST_POLL_MS = 15_000;

const ListContext = React.createContext<{
  ids: ReadonlySet<string>;
  byId: ReadonlyMap<string, DatabaseRuntimeView | null>;
  failed: boolean;
} | null>(null);

/** One poll for every card of a list: a request per card was twenty a second on a large team. */
export function DatabaseListRuntimeShare({
  ids,
  children,
}: {
  ids: readonly string[];
  children: React.ReactNode;
}) {
  const key = [...ids].sort().join(",");
  const [byId, setById] = React.useState<
    ReadonlyMap<string, DatabaseRuntimeView | null>
  >(() => new Map());
  const { error } = usePoll(
    async (signal) => {
      const { overviewDatabaseStates } = await gql<ListResponse>(
        OVERVIEW_DATABASE_STATES_QUERY,
        { databaseIds: key.split(",") },
        signal,
      );
      setById(
        new Map<string, DatabaseRuntimeView | null>(
          overviewDatabaseStates.map(({ databaseId, runtime }) => [
            databaseId,
            runtime && { ...runtime, missing: [], containers: [] },
          ]),
        ),
      );
    },
    LIST_POLL_MS,
    { enabled: key !== "", key },
  );
  const failed = error != null;
  const value = React.useMemo(
    () => ({ ids: new Set(key.split(",")), byId, failed }),
    [key, byId, failed],
  );
  return React.createElement(ListContext.Provider, { value }, children);
}

const { Share, useShared } = sharedPoll<DatabaseRuntimeView>(
  async (databaseId, signal) =>
    (await gql<Response>(DATABASE_RUNTIME_QUERY, { databaseId }, signal))
      .databaseRuntime,
  DEFAULT_POLL_MS,
);

/** One poll of the database's runtime for every reader on its pages. */
export function DatabaseRuntimeShare({
  databaseId,
  children,
}: {
  databaseId: string;
  children: React.ReactNode;
}) {
  return React.createElement(Share, { id: databaseId }, children);
}

/** The database's live state while `enabled`; nothing while its last read failed, and `failed` says so. */
export function useDatabaseRuntime(
  databaseId: string,
  { enabled = true }: { enabled?: boolean } = {},
): { runtime: DatabaseRuntimeView | null; failed: boolean } {
  const list = React.useContext(ListContext);
  const inList = list?.ids.has(databaseId) ? list : null;
  const own = useShared(databaseId, { enabled: enabled && !inList });
  const value = inList ? (inList.byId.get(databaseId) ?? null) : own.value;
  const failed = enabled && (inList ? inList.failed : own.failed);
  return { runtime: enabled && !failed ? value : null, failed };
}
