"use client";

import * as React from "react";
import { gql } from "@/lib/graphql-client";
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

export interface DatabaseRuntimeView extends RuntimeSnapshot {
  containers: RuntimeContainerView[];
}

type Response = { databaseRuntime: DatabaseRuntimeView | null };

const DEFAULT_POLL_MS = 5_000;

/** The database's live state while `enabled`; nothing while its last read failed, and `failed` says so. */
export function useDatabaseRuntime(
  databaseId: string,
  {
    enabled = true,
    pollMs = DEFAULT_POLL_MS,
  }: { enabled?: boolean; pollMs?: number } = {},
): { runtime: DatabaseRuntimeView | null; failed: boolean } {
  const [runtime, setRuntime] = React.useState<DatabaseRuntimeView | null>(
    null,
  );
  const { error } = usePoll(
    async (signal) => {
      const data = await gql<Response>(
        DATABASE_RUNTIME_QUERY,
        { databaseId },
        signal,
      );
      setRuntime(data.databaseRuntime);
    },
    pollMs,
    { enabled, key: databaseId },
  );
  const failed = enabled && error != null;
  return { runtime: enabled && !failed ? runtime : null, failed };
}
