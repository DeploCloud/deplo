const REATTACH_MS = [1_000, 2_000, 4_000, 8_000, 10_000];
const MAX_REATTACHES = 60;
// A stream that held this long was a real start, not one more turn of a crash loop.
const STEADY_MS = 60_000;

/** The wait before attaching again and the new count of tries in a row, or null once they are spent. */
export function nextReattach(
  tries: number,
  liveForMs: number,
): { tries: number; waitMs: number } | null {
  const spent = liveForMs >= STEADY_MS ? 0 : tries;
  if (spent >= MAX_REATTACHES) return null;
  return {
    tries: spent + 1,
    waitMs: REATTACH_MS[Math.min(spent, REATTACH_MS.length - 1)],
  };
}

// About 35 s, a restart of the panel; `onServerBack` says when a longer absence ends.
const MAX_REOPENS = 6;

/** The same for a stream whose connection was cut, when nothing says the App is up. */
export function nextReopen(
  tries: number,
  liveForMs: number,
): { tries: number; waitMs: number } | null {
  const next = nextReattach(tries, liveForMs);
  return next && next.tries <= MAX_REOPENS ? next : null;
}
