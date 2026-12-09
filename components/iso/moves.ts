import type { Easing, Transition } from "motion/react";

import { EASE_OUT } from "@/components/motion/presets";

/** What an `Iso` plays: its frames and timing, and the frame it rests on when motion is reduced. */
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

/** One value's own keyframe times inside a `loop`, on the loop's clock. */
export const track = (times: number[], t?: Transition) => ({
  ...t,
  times,
  inherit: true,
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

/** A dashed line's dashes running along it. */
export const MARCH = loop(
  "march",
  { strokeDashoffset: [0, -16] },
  { duration: 1.2, ease: "linear" },
  { strokeDashoffset: 0 },
);

export const BOB = loop(
  "bob",
  { y: [0, -8] },
  { duration: 2, ease: "easeInOut", repeatType: "reverse" },
  { y: 0 },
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

/** Draws a `pathLength={1}` line on, each time `on` turns true. */
export const draw = (on: boolean): Move => ({
  name: "draw",
  animate: on ? { strokeDashoffset: [1, 0] } : {},
  transition: { duration: 0.9, ease: "easeOut" },
  still: on ? { strokeDashoffset: 0 } : {},
});
