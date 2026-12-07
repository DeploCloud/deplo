import * as React from "react";

const noSubscribe = () => () => {};

/** False on the server and in the first client render, so a clock or locale waits for the viewer's. */
export function useHydrated(): boolean {
  return React.useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
}
