"use client";

import { useCallback, useState } from "react";

// A pending flag for slow mutations. Not useTransition: React batches pending
// transitions, so leaving the page would wait for the mutation to return.
export function useAction(): [boolean, (action: () => Promise<void>) => void] {
  const [running, setRunning] = useState(0);
  const start = useCallback((action: () => Promise<void>) => {
    setRunning((n) => n + 1);
    void action().finally(() => setRunning((n) => n - 1));
  }, []);
  return [running > 0, start];
}
