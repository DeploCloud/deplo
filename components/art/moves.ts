import type { Easing, Transition } from "motion/react";

import { EASE_OUT } from "@/components/motion/presets";

/** What a `Moving` plays: its frames and timing, and the frame it rests on when motion is reduced. */
export type Move = {
  name: string;
  initial?: false | Record<string, number>;
  animate: Record<string, number | number[]>;
  transition: Transition;
  still: Record<string, number>;
};

/** A move that repeats forever. */
export const loop = (
  name: string,
  animate: Move["animate"],
  transition: Transition,
  still: Move["still"],
): Move => ({
  name,
  animate,
  transition: { repeat: Infinity, ...transition },
  still,
});

const frac = (n: number) => Math.round((n - Math.floor(n)) * 100) / 100;

// A deterministic per-element tempo, so no two loops in a drawing move in step.
const beat = (seed: number) => ({
  duration: 0.8 + frac(seed * 0.618034 + 0.13) * 0.8,
  delay: frac(seed * 0.414214 + 0.57) * 2,
});

/** On and dim, back and forth; a `seed` gives it a tempo of its own. */
export const blink = (seed?: number) =>
  loop(
    "blink",
    { opacity: [1, 0.25] },
    {
      duration: 1,
      ease: "easeInOut",
      repeatType: "reverse",
      ...(seed === undefined ? {} : beat(seed)),
    },
    { opacity: 1 },
  );

/** A dashed line's dashes running along it; `period` is one dash and its gap. */
export const march = (period: number, duration = 1.2) =>
  loop(
    "march",
    { strokeDashoffset: [0, -period] },
    { duration, ease: "linear" },
    { strokeDashoffset: 0 },
  );

/** Drifting by `x`, `y` and back. */
export const drift = (x: number, y: number, duration = 2, delay = 0) =>
  loop(
    "drift",
    { x: [0, x], y: [0, y] },
    { duration, delay, ease: "easeInOut", repeatType: "reverse" },
    { x: 0, y: 0 },
  );

/** A ring born full that grows and dies at zero. */
export const wave = (duration = 2.4) =>
  loop(
    "wave",
    { scale: [1, 2.2], opacity: [1, 0] },
    { duration, ease: "easeOut" },
    { scale: 1, opacity: 1 },
  );

const DRAWN: Record<string, number> = { x: 0, y: 0, scale: 1, opacity: 1 };

/** Lands once on its drawn position, coming from `from`. */
export function enter(
  from: Record<string, number>,
  duration: number,
  delay = 0,
  ease: Easing = EASE_OUT,
): Move {
  const to = Object.fromEntries(Object.keys(from).map((k) => [k, DRAWN[k]]));
  return {
    name: "enter",
    initial: from,
    animate: to,
    transition: { duration, delay, ease },
    still: to,
  };
}

/** Eases to `to` whenever it changes, and starts there. */
export const glide = (
  to: Record<string, number>,
  duration: number,
  ease: Easing,
): Move => ({
  name: "glide",
  initial: false,
  animate: to,
  transition: { duration, ease },
  still: to,
});
