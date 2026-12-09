"use client";

import * as React from "react";
import { gql } from "@/lib/graphql-client";
import { sharedPoll } from "@/components/shared/shared-poll";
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
  options: { enabled?: boolean; pollMs?: number } = {},
): { runtime: DatabaseRuntimeView | null; failed: boolean } {
  const { value, failed } = useShared(databaseId, options);
  return { runtime: failed ? null : value, failed };
}
