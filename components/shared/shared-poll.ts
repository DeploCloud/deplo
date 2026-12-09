"use client";

import * as React from "react";
import { usePoll } from "@/components/shared/use-poll";

/** The last answer, and whether the last read failed (the poll keeps trying). */
export type SharedRead<T> = { value: T | null; failed: boolean };

type Share<T> = SharedRead<T> & { id: string; want: () => () => void };

/** One poll per page for every reader under its `Share`, running while any of them wants it; a reader outside one polls on its own. */
export function sharedPoll<T>(
  read: (id: string, signal: AbortSignal) => Promise<T | null>,
  every: number,
) {
  const Context = React.createContext<Share<T> | null>(null);

  function Share({
    id,
    seed,
    children,
  }: {
    id: string;
    seed?: T | null;
    children?: React.ReactNode;
  }) {
    // Undefined until the first poll answers; until then the server's own fresh read, never a stored status.
    const [polled, setPolled] = React.useState<T | null>();
    const [wanted, setWanted] = React.useState(0);
    const want = React.useCallback(() => {
      setWanted((n) => n + 1);
      return () => setWanted((n) => n - 1);
    }, []);
    const { error } = usePoll(
      async (signal) => setPolled(await read(id, signal)),
      every,
      { enabled: wanted > 0, key: id },
    );
    const value = polled !== undefined ? polled : (seed ?? null);
    const failed = error != null;
    const share = React.useMemo(
      () => ({ id, value, failed, want }),
      [id, value, failed, want],
    );
    return React.createElement(Context.Provider, { value: share }, children);
  }

  function useShared(
    id: string,
    {
      enabled = true,
      pollMs = every,
    }: { enabled?: boolean; pollMs?: number } = {},
  ): SharedRead<T> {
    const share = React.useContext(Context);
    const shared = share?.id === id ? share : null;
    const want = shared?.want;
    React.useEffect(() => {
      if (enabled && want) return want();
    }, [enabled, want]);

    const [own, setOwn] = React.useState<T | null>(null);
    const { error } = usePoll(
      async (signal) => setOwn(await read(id, signal)),
      pollMs,
      { enabled: enabled && !shared, key: id },
    );

    if (!enabled) return { value: null, failed: false };
    return shared
      ? { value: shared.value, failed: shared.failed }
      : { value: own, failed: error != null };
  }

  return { Share, useShared };
}
