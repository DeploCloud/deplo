"use client";

import * as React from "react";

/** One read; return false to stop until restarted. Pass the signal to the fetch. */
export type PollTick = (signal: AbortSignal) => unknown;

export type PollEnv = {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
  visible: () => boolean;
  onVisible: (fn: () => void) => () => void;
};

export type Poller = {
  stop: () => void;
  now: () => void;
  setEvery: (ms: number) => void;
};

// `focus` also wakes it on window focus and on a back/forward cache restore.
const browser = (focus = false): PollEnv => ({
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (id) => window.clearTimeout(id as number),
  visible: () => document.visibilityState === "visible",
  onVisible: (fn) => {
    const wake = focus ? (["focus", "pageshow"] as const) : [];
    document.addEventListener("visibilitychange", fn);
    for (const e of wake) window.addEventListener(e, fn);
    return () => {
      document.removeEventListener("visibilitychange", fn);
      for (const e of wake) window.removeEventListener(e, fn);
    };
  },
});

/** Runs `tick`, then again `ms` after each run settles; nothing while the page is hidden, once on its return. */
export function poll(
  tick: PollTick,
  ms: number,
  settled: (error: unknown) => void,
  {
    immediate = true,
    env = browser(),
  }: { immediate?: boolean; env?: PollEnv } = {},
): Poller {
  let every = ms;
  let timer: unknown;
  let current: AbortController | undefined;
  let halted = false;
  let stopped = false;

  const clear = () => {
    if (timer !== undefined) env.clearTimeout(timer);
    timer = undefined;
  };
  const wait = () => {
    timer = env.setTimeout(due, every);
  };
  const due = () => {
    timer = undefined;
    if (env.visible()) void run();
  };
  const run = async () => {
    clear();
    current?.abort();
    halted = false;
    const mine = (current = new AbortController());
    let again = true;
    let error: unknown = null;
    try {
      again = (await tick(mine.signal)) !== false;
    } catch (e) {
      error = e;
    }
    if (mine !== current || stopped) return;
    current = undefined;
    settled(error);
    if (again) wait();
    else halted = true;
  };

  const off = env.onVisible(() => {
    if (!stopped && !halted && env.visible()) void run();
  });
  if (immediate) due();
  else wait();

  return {
    stop: () => {
      stopped = true;
      clear();
      current?.abort();
      off();
    },
    now: () => {
      if (!stopped) void run();
    },
    setEvery: (next) => {
      if (next === every) return;
      every = next;
      if (timer !== undefined) {
        clear();
        wait();
      }
    },
  };
}

/**
 * Polls `tick` every `every` ms while `enabled`, never two at once; a new `key` restarts it.
 * `error` is what the last run threw, `refresh` runs it now.
 */
export function usePoll(
  tick: PollTick,
  every: number,
  {
    enabled = true,
    immediate = true,
    focus = false,
    key,
  }: {
    enabled?: boolean;
    immediate?: boolean;
    focus?: boolean;
    key?: unknown;
  } = {},
): { error: unknown; refresh: () => void } {
  const [error, setError] = React.useState<unknown>(null);
  const poller = React.useRef<Poller | null>(null);
  const ms = React.useRef(every);
  const onTick = React.useEffectEvent((signal: AbortSignal) => tick(signal));

  React.useEffect(() => {
    if (!enabled) return;
    const p = poll((signal) => onTick(signal), ms.current, setError, {
      immediate,
      env: browser(focus),
    });
    poller.current = p;
    return () => {
      p.stop();
      poller.current = null;
      setError(null);
    };
  }, [enabled, immediate, focus, key]);

  React.useEffect(() => {
    ms.current = every;
    poller.current?.setEvery(every);
  }, [every]);

  const refresh = React.useCallback(() => poller.current?.now(), []);
  return { error, refresh };
}
