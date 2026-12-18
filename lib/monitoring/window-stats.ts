import { GAP_MS } from "./chart-gaps";

export interface Spread {
  avg: number;
  peak: number;
  peakTs: number;
}

/** The average and the peak of a window of samples, and when the peak was. */
export function spread<T extends { ts: number }>(
  xs: readonly T[],
  pick: (x: T) => number,
): Spread {
  if (xs.length === 0) return { avg: 0, peak: 0, peakTs: 0 };
  let sum = 0;
  let top = xs[0];
  for (const x of xs) {
    sum += pick(x);
    if (pick(x) > pick(top)) top = x;
  }
  return { avg: sum / xs.length, peak: pick(top), peakTs: top.ts };
}

/** Bytes moved over a window of per-second rates, leaving out the gaps the chart hatches. */
export function transferred<T extends { ts: number }>(
  xs: readonly T[],
  pick: (x: T) => number,
): number {
  let bytes = 0;
  for (let i = 1; i < xs.length; i++) {
    const dt = xs[i].ts - xs[i - 1].ts;
    if (dt > 0 && dt <= GAP_MS) bytes += (pick(xs[i]) * dt) / 1000;
  }
  return bytes;
}
