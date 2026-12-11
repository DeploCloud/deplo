"use client";

import * as React from "react";
import { gql } from "@/lib/graphql-client";
import type { RuntimeSnapshot } from "@/lib/apps/display-status";
import { sharedPoll } from "@/components/shared/shared-poll";

const APP_RUNTIME_QUERY = /* GraphQL */ `
  query AppRuntime($appId: ID!) {
    appRuntime(appId: $appId) {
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

export interface RuntimeContainerView {
  name: string;
  service: string;
  state: string;
  health: string;
  restartCount: number;
  startedAtUnix?: number;
  running: boolean;
  exposed: boolean;
}

export interface AppRuntimeView extends RuntimeSnapshot {
  containers: RuntimeContainerView[];
}

type Response = { appRuntime: AppRuntimeView | null };

const POLL_MS = 5_000;

const { Share, useShared } = sharedPoll<AppRuntimeView>(
  async (appId, signal) =>
    (await gql<Response>(APP_RUNTIME_QUERY, { appId }, signal)).appRuntime,
  POLL_MS,
);

/** One poll of the App's runtime for every reader on its pages, running while any of them wants it. */
export function AppRuntimeShare({
  appId,
  seed,
  status,
  children,
}: {
  appId: string;
  seed: AppRuntimeView | null | undefined;
  status: string;
  children: React.ReactNode;
}) {
  return React.createElement(
    Share,
    { id: appId, seed, epoch: status },
    children,
  );
}

/** The App's live state while `enabled`; nothing while its last read failed, and `failed` says so. `current` is false until a read after the App's status last moved. */
export function useAppRuntime(
  appId: string,
  { enabled = true }: { enabled?: boolean } = {},
): { runtime: AppRuntimeView | null; failed: boolean; current: boolean } {
  const { value, failed, current } = useShared(appId, { enabled });
  return { runtime: failed ? null : value, failed, current };
}
