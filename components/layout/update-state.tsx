"use client";

import * as React from "react";

import { gqlAction } from "@/lib/graphql-client";

// What Update installs (the newest release, or an update stop before it), and a security fix this instance lacks.
export interface UpstreamUpdate {
  next: string | null;
  current: string;
  securityFix: string | null;
}

// The update under way, from the server: it survives leaving the page and shows to every admin.
export interface RunningUpdate {
  version: string;
  commit: string | null;
  logPath: string | null;
  actor: string | null;
  mine: boolean;
  stalled: boolean;
}

type Running = {
  running: RunningUpdate | null;
  refresh: () => Promise<void>;
};

const UpdateContext = React.createContext<UpstreamUpdate | null>(null);
const AutoUpdatesContext = React.createContext(false);
const RunningContext = React.createContext<Running>({
  running: null,
  refresh: async () => {},
});

const RUNNING_QUERY = /* GraphQL */ `
  query RunningDeploUpdate {
    runningDeploUpdate {
      version
      commit
      logPath
      actor
      mine
      stalled
    }
  }
`;
const RUNNING_POLL_MS = 5000;

// Undefined when the read failed: Deplo is unreachable while it restarts, so the last answer stands.
async function readRunning(): Promise<RunningUpdate | null | undefined> {
  const res = await gqlAction<
    { runningDeploUpdate: RunningUpdate | null },
    RunningUpdate | null
  >(RUNNING_QUERY, undefined, (d) => d.runningDeploUpdate);
  return res.ok ? (res.data ?? null) : undefined;
}

const UPDATE_QUERY = /* GraphQL */ `
  query UpstreamUpdate {
    updateInfo {
      updateAvailable
      next
      current
      securityFix
      automatic {
        enabled
        blockedBy
      }
    }
  }
`;

type Info = {
  updateAvailable: boolean;
  next: string | null;
  current: string;
  securityFix: string | null;
  automatic: { enabled: boolean; blockedBy: string | null } | null;
};

export function UpdateProvider({
  enabled,
  children,
}: {
  enabled: boolean;
  children: React.ReactNode;
}) {
  const [update, setUpdate] = React.useState<UpstreamUpdate | null>(null);
  const [autoUpdates, setAutoUpdates] = React.useState(false);
  const [running, setRunning] = React.useState<RunningUpdate | null>(null);

  const keep = (r: RunningUpdate | null | undefined) => {
    if (r !== undefined) setRunning(r);
  };
  const refresh = React.useCallback(() => readRunning().then(keep), []);

  React.useEffect(() => {
    if (enabled) void readRunning().then(keep);
  }, [enabled]);

  const busy = running !== null && !running.stalled;
  React.useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => void refresh(), RUNNING_POLL_MS);
    return () => clearInterval(timer);
  }, [busy, refresh]);

  const runningValue = React.useMemo(
    () => ({ running, refresh }),
    [running, refresh],
  );

  React.useEffect(() => {
    if (!enabled) return;
    let active = true;
    void gqlAction<{ updateInfo: Info | null }, Info | null>(
      UPDATE_QUERY,
      undefined,
      (d) => d.updateInfo,
    ).then((res) => {
      if (!active || !res.ok || !res.data) return;
      const d = res.data;
      setAutoUpdates(
        Boolean(d.automatic?.enabled && d.automatic.blockedBy === null),
      );
      const next = d.updateAvailable ? d.next : null;
      if (!next && !d.securityFix) return;
      setUpdate({ next, current: d.current, securityFix: d.securityFix });
    });
    return () => {
      active = false;
    };
  }, [enabled]);

  return (
    <UpdateContext.Provider value={update}>
      <AutoUpdatesContext.Provider value={autoUpdates}>
        <RunningContext.Provider value={runningValue}>
          {children}
        </RunningContext.Provider>
      </AutoUpdatesContext.Provider>
    </UpdateContext.Provider>
  );
}

export function useUpstreamUpdate(): UpstreamUpdate | null {
  return React.useContext(UpdateContext);
}

export function useRunningUpdate(): Running {
  return React.useContext(RunningContext);
}

/** Deplo installs new versions by itself here: on, and nothing pausing it. */
export function useAutoUpdatesActive(): boolean {
  return React.useContext(AutoUpdatesContext);
}
