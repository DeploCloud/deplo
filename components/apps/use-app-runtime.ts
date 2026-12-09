"use client";

import * as React from "react";
import { gql } from "@/lib/graphql-client";
import type { RuntimeSnapshot } from "@/lib/apps/display-status";
import { usePoll } from "@/components/shared/use-poll";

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

const read = async (appId: string, signal: AbortSignal) =>
  (await gql<Response>(APP_RUNTIME_QUERY, { appId }, signal)).appRuntime;

type Share = {
  appId: string;
  runtime: AppRuntimeView | null;
  want: () => () => void;
};

const ShareContext = React.createContext<Share | null>(null);

/** One poll of the App's runtime for every reader on its pages, running while any of them wants it. */
export function AppRuntimeShare({
  appId,
  seed,
  children,
}: {
  appId: string;
  seed: AppRuntimeView | null | undefined;
  children: React.ReactNode;
}) {
  // Undefined until the first poll answers; until then the server's own fresh read, never a stored status.
  const [polled, setPolled] = React.useState<AppRuntimeView | null>();
  const [wanted, setWanted] = React.useState(0);
  const want = React.useCallback(() => {
    setWanted((n) => n + 1);
    return () => setWanted((n) => n - 1);
  }, []);
  usePoll(async (signal) => setPolled(await read(appId, signal)), POLL_MS, {
    enabled: wanted > 0,
  });
  const runtime = polled !== undefined ? polled : (seed ?? null);
  const share = React.useMemo(
    () => ({ appId, runtime, want }),
    [appId, runtime, want],
  );
  return React.createElement(ShareContext.Provider, { value: share }, children);
}

export function useAppRuntime(
  appId: string,
  { enabled = true }: { enabled?: boolean } = {},
): AppRuntimeView | null {
  const share = React.useContext(ShareContext);
  const shared = share?.appId === appId ? share : null;
  const want = shared?.want;
  React.useEffect(() => {
    if (enabled && want) return want();
  }, [enabled, want]);

  const [own, setOwn] = React.useState<AppRuntimeView | null>(null);
  usePoll(async (signal) => setOwn(await read(appId, signal)), POLL_MS, {
    enabled: enabled && !shared,
    key: appId,
  });

  if (!enabled) return null;
  return shared ? shared.runtime : own;
}
