import * as React from "react";

const CLICK_GAP_MS = 2000;

/** Counts clicks made one right after the other, and calls `onReached` at `times` of them. */
export function useSecretClicks(times: number, onReached: () => void) {
  const clicks = React.useRef({ n: 0, at: 0 });
  return () => {
    const c = clicks.current;
    const now = Date.now();
    c.n = now - c.at < CLICK_GAP_MS ? c.n + 1 : 1;
    c.at = now;
    if (c.n < times) return;
    c.n = 0;
    onReached();
  };
}
