"use client";

import * as React from "react";
import { gqlSubscribe } from "@/lib/graphql-client";
import { useRouter } from "@/lib/nav";
import type { AppStatus } from "@/lib/types/app";
import type { DeploymentStatus } from "@/lib/types/deployment";
import {
  AppRuntimeShare,
  type AppRuntimeView,
} from "@/components/apps/use-app-runtime";

export type LiveApp = {
  id: string;
  slug: string;
  status: AppStatus;
  productionUrl: string | null;
  latestDeploymentId: string | null;
  latestDeploymentStatus: DeploymentStatus | null;
  latestScreenshotAt: string | null;
  restartLoopStoppedAt: string | null;
  restartsPausedAt: string | null;
  /** What the server read off the App's containers as it rendered the page. */
  runtime?: { at: number; value: AppRuntimeView | null };
};

const PROJECT_STATUS_SUBSCRIPTION = /* GraphQL */ `
  subscription AppStatus($slug: String!) {
    appStatus(slug: $slug) {
      id
      slug
      status
      productionUrl
      restartLoopStoppedAt
      restartsPausedAt
      latestDeployment {
        id
        status
        screenshotAt
      }
    }
  }
`;

type SubResult = {
  appStatus: {
    id: string;
    slug: string;
    status: AppStatus;
    productionUrl: string | null;
    restartLoopStoppedAt: string | null;
    restartsPausedAt: string | null;
    latestDeployment: {
      id: string;
      status: DeploymentStatus;
      screenshotAt: string | null;
    } | null;
  };
};

// Wide enough for a slow first load; a page reopened later than this asks the agent again.
const SEED_MS = 15_000;

const LiveAppContext = React.createContext<LiveApp | null>(null);

export function AppLiveStatusProvider({
  initial,
  storeUpdate,
  runtimeSeed,
  children,
}: {
  initial: LiveApp;
  /** An App kept updated from the App Store, and whether an update ran as the page rendered. */
  storeUpdate?: { running: boolean } | null;
  runtimeSeed?: Promise<LiveApp["runtime"] | null> | null;
  children: React.ReactNode;
}) {
  // Keyed by slug in the layout, so it remounts and re-seeds from `initial`; no re-seed effect.
  const [live, setLive] = React.useState<LiveApp>(initial);
  const router = useRouter();

  React.useEffect(() => {
    let cancelled = false;
    void runtimeSeed?.then((runtime) => {
      // A page reopened from the router cache replays an old read: only a fresh one counts as live.
      if (cancelled || !runtime || Date.now() - runtime.at >= SEED_MS) return;
      setLive((prev) => ({ ...prev, runtime }));
    });
    return () => {
      cancelled = true;
    };
  }, [runtimeSeed]);
  // The pages under it are server-rendered: re-read them when the latest deploy moves on.
  const seenDeploy = React.useRef(
    `${initial.latestDeploymentId}:${initial.latestDeploymentStatus}:${initial.latestScreenshotAt}`,
  );

  // The answer carries no update, so each one of a managed App re-reads the page. The first
  // only says how things stand, which the page knows unless an update moved on meanwhile.
  const managed = Boolean(storeUpdate);
  const readNext = React.useRef(storeUpdate?.running ?? false);

  React.useEffect(() => {
    const unsubscribe = gqlSubscribe<SubResult>(
      PROJECT_STATUS_SUBSCRIPTION,
      { slug: initial.slug },
      (data) => {
        const p = data.appStatus;
        if (!p) return;
        setLive((prev) => ({
          runtime: prev.runtime,
          id: p.id,
          slug: p.slug,
          status: p.status,
          productionUrl: p.productionUrl,
          restartLoopStoppedAt: p.restartLoopStoppedAt,
          restartsPausedAt: p.restartsPausedAt,
          latestDeploymentId: p.latestDeployment?.id ?? null,
          latestDeploymentStatus: p.latestDeployment?.status ?? null,
          latestScreenshotAt: p.latestDeployment?.screenshotAt ?? null,
        }));
        // A picture lands after Ready, so it is part of what makes the page stale.
        const deploy = `${p.latestDeployment?.id ?? null}:${p.latestDeployment?.status ?? null}:${p.latestDeployment?.screenshotAt ?? null}`;
        if (deploy !== seenDeploy.current || (managed && readNext.current))
          router.refresh();
        seenDeploy.current = deploy;
        readNext.current = true;
      },
    );
    return unsubscribe;
  }, [initial.slug, managed, router]);

  return (
    <LiveAppContext.Provider value={live}>
      <AppRuntimeShare
        appId={live.id}
        seed={live.runtime?.value}
        status={live.status}
      >
        {children}
      </AppRuntimeShare>
    </LiveAppContext.Provider>
  );
}

export function useLiveApp(): LiveApp | null {
  return React.useContext(LiveAppContext);
}

export function useLiveStatus(fallback: AppStatus): AppStatus {
  return useLiveApp()?.status ?? fallback;
}

export function useNeverDeployed(): boolean {
  const live = useLiveApp();
  return !!live && live.latestDeploymentId === null && live.status === "idle";
}

export function useRestartsPaused(): boolean {
  return !!useLiveApp()?.restartsPausedAt;
}

export function useLiveRunning(fallback: boolean): boolean {
  const live = useLiveApp();
  return live ? live.status === "active" : fallback;
}
