"use client";

import * as React from "react";

import { gqlAction } from "@/lib/graphql-client";
import { usePoll } from "@/components/shared/use-poll";
import type { UpdateStep } from "@/lib/data/update-stops/step";

// What Update installs (a release, an update stop or developer mode's commit), and a security fix this instance lacks.
export interface UpstreamUpdate {
  target: string | null;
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
  step: UpdateStep;
  /** When it started, on this browser's clock. */
  startedAt: number;
  typicalSeconds: number;
}

/** Deplo goes quiet only to restart, so a read that fails around then means the new version is starting. */
export function whileUnreachable(run: RunningUpdate): RunningUpdate {
  const last = run.commit ? "backup" : "download";
  return run.step === "restart" || run.step === last
    ? { ...run, step: "start" }
    : run;
}

type Running = {
  running: RunningUpdate | null;
  refresh: () => Promise<void>;
};

const UpdateContext = React.createContext<UpstreamUpdate | null>(null);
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
      step
      elapsedSeconds
      typicalSeconds
    }
  }
`;
const RUNNING_POLL_MS = 2000;

// Undefined when the read failed: Deplo is unreachable while it restarts, so the last answer stands.
async function readRunning(
  signal?: AbortSignal,
): Promise<RunningUpdate | null | undefined> {
  type Read = Omit<RunningUpdate, "startedAt"> & { elapsedSeconds: number };
  const res = await gqlAction<{ runningDeploUpdate: Read | null }, Read | null>(
    RUNNING_QUERY,
    undefined,
    (d) => d.runningDeploUpdate,
    { signal },
  );
  if (!res.ok) return undefined;
  if (!res.data) return null;
  const { elapsedSeconds, ...run } = res.data;
  return { ...run, startedAt: Date.now() - elapsedSeconds * 1000 };
}

const UPDATE_QUERY = /* GraphQL */ `
  query UpstreamUpdate {
    updateInfo {
      updateAvailable
      next
      current
      securityFix
      dev {
        sha
        blocked
      }
    }
  }
`;

type Info = {
  updateAvailable: boolean;
  next: string | null;
  current: string;
  securityFix: string | null;
  dev: { sha: string; blocked: string | null } | null;
};

// Developer mode's commit wins: the server offers it only when it is newer than `next`.
export function upstreamUpdate(d: Info): UpstreamUpdate | null {
  const target =
    d.dev && d.dev.blocked === null
      ? `commit ${d.dev.sha.slice(0, 7)}`
      : d.updateAvailable
        ? d.next
        : null;
  if (!target && !d.securityFix) return null;
  return { target, current: d.current, securityFix: d.securityFix };
}

export function UpdateProvider({
  enabled,
  children,
}: {
  enabled: boolean;
  children: React.ReactNode;
}) {
  const [update, setUpdate] = React.useState<UpstreamUpdate | null>(null);
  const [running, setRunning] = React.useState<RunningUpdate | null>(null);

  const keep = (r: RunningUpdate | null | undefined) => {
    setRunning((last) => {
      if (r === undefined) return last && whileUnreachable(last);
      // Each read counts whole seconds from the server: the first one stands, so the bar never steps back.
      return r && last?.version === r.version && last.commit === r.commit
        ? { ...r, startedAt: Math.min(last.startedAt, r.startedAt) }
        : r;
    });
  };
  const refresh = React.useCallback(() => readRunning().then(keep), []);

  React.useEffect(() => {
    if (enabled) void readRunning().then(keep);
  }, [enabled]);

  const busy = running !== null && !running.stalled;
  usePoll(async (signal) => keep(await readRunning(signal)), RUNNING_POLL_MS, {
    enabled: busy,
    immediate: false,
  });

  // The run this admin started closes when Deplo boots again: load the panel it booted.
  const mine = React.useRef(false);
  React.useEffect(() => {
    if (running?.mine && !running.stalled) mine.current = true;
    else if (!running && mine.current) window.location.reload();
  }, [running]);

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
      setUpdate(upstreamUpdate(res.data));
    });
    return () => {
      active = false;
    };
  }, [enabled]);

  return (
    <UpdateContext.Provider value={update}>
      <RunningContext.Provider value={runningValue}>
        {children}
      </RunningContext.Provider>
    </UpdateContext.Provider>
  );
}

export function useUpstreamUpdate(): UpstreamUpdate | null {
  return React.useContext(UpdateContext);
}

export function useRunningUpdate(): Running {
  return React.useContext(RunningContext);
}
