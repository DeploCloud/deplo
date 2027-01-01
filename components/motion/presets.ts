import type { MotionProps } from "motion/react";

export const EASE_OUT = [0.22, 1, 0.36, 1] as const;
export const EASE_SHEET = [0.32, 0.72, 0, 1] as const;

// One scale. Arriving spends most of its travel in the first frames, so it never feels waited for;
// leaving is shorter still, since whoever closed something is already on to the next thing.
export const QUICK = { duration: 0.18, ease: EASE_OUT } as const;
export const LEAVE = { duration: 0.12, ease: "easeOut" } as const;
/** In place: Collapse, chevrons, accordions, heights, the pill under the active tab. */
export const EXPAND = { duration: 0.24, ease: EASE_OUT } as const;

/** A menu, popover, tooltip or dialog growing out of its trigger (Radix's transform-origin). */
export const POP: MotionProps = {
  initial: { opacity: 0, scale: 0.95 },
  animate: { opacity: 1, scale: 1 },
  exit: { opacity: 0, scale: 0.97, transition: LEAVE },
  transition: QUICK,
};

export const FADE: MotionProps = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0, transition: LEAVE },
  transition: QUICK,
};

/** Below md every modal is a bottom sheet rising from the edge. */
export const RISE: MotionProps = {
  initial: { y: "100%" },
  animate: { y: 0, transition: { duration: 0.42, ease: EASE_SHEET } },
  exit: { y: "100%", transition: { duration: 0.28, ease: EASE_SHEET } },
};

/** The scrim under a bottom sheet, on the sheet's own beat. */
export const RISE_SCRIM: MotionProps = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: 0.42, ease: EASE_SHEET } },
  exit: { opacity: 0, transition: { duration: 0.28, ease: EASE_SHEET } },
};

/** The skeleton blink, for anything standing in for content that is loading. */
export function pulse(from = 1): MotionProps {
  return {
    animate: { opacity: [from, 0.5, from] },
    transition: { duration: 2, ease: [0.4, 0, 0.6, 1], repeat: Infinity },
  };
}
export const PULSE = pulse();

/** Fades out what the collapsed sidebar rail has no room for. */
export function railFade(hidden: boolean): MotionProps {
  return {
    initial: false,
    animate: { opacity: hidden ? 0 : 1 },
    transition: EXPAND,
  };
}

/** A floating pill dropping into place from just above it, and lifting back out. */
export const FLOAT_IN: MotionProps = {
  initial: { opacity: 0, y: -10, scale: 0.95 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: {
    opacity: 0,
    y: -10,
    scale: 0.95,
    transition: LEAVE,
  },
  transition: QUICK,
};
