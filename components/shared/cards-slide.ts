import * as React from "react";
import { animate, useReducedMotionConfig, type Transition } from "motion/react";

import { EASE_OUT } from "@/components/motion/presets";

export type SlideAt = { page: string; key: string; depth: number };
export type CardsSlide = "forward" | "back" | "swap";
type Direction = Exclude<CardsSlide, "swap">;

// Arriving on a page has no direction, so it only grows in; deeper or level slides in from the
// right, shallower from the left, and staying put does not move.
export function cardsSlide(
  from: SlideAt | null,
  to: SlideAt,
): CardsSlide | undefined {
  if (!from || from.page !== to.page) return "swap";
  if (from.key === to.key) return undefined;
  return to.depth >= from.depth ? "forward" : "back";
}

const BEAT_MS = 30;
const LAST_BEAT = 8;
const SHIFT = 24;
const CARDS = ".deplo-cards > *";

/** Where the nth card of a grid starts and how it gets home: one 30ms beat apart, up to the 9th. */
export function cardArrival(slide: CardsSlide, i: number, skipMs = 0) {
  const wait = Math.min(i, LAST_BEAT) * BEAT_MS;
  // A scale alone on the slide's curve is over in ~80ms, before the eye sees it.
  if (slide === "swap")
    return {
      from: { opacity: 0, x: 0, scale: 0.9 },
      transition: {
        duration: 0.5,
        ease: [0.33, 1, 0.68, 1] as const,
        delay: (wait - skipMs) / 1000,
      } satisfies Transition,
    };
  return {
    from: { opacity: 0, x: slide === "forward" ? SHIFT : -SHIFT, scale: 0.95 },
    transition: {
      duration: 0.32,
      ease: EASE_OUT,
      delay: wait / 1000,
    } satisfies Transition,
  };
}

/** The old cards leave toward where you came from. */
export function cardsDeparture(to: Direction) {
  return {
    to: { opacity: 0, x: to === "forward" ? -SHIFT : SHIFT },
    transition: { duration: 0.16, ease: "easeIn" } satisfies Transition,
  };
}

function clear(el: HTMLElement) {
  el.style.removeProperty("opacity");
  el.style.removeProperty("transform");
}

function arrive(root: Element, slide: CardsSlide, skipMs: number) {
  for (const grid of root.querySelectorAll(".deplo-cards"))
    Array.from(grid.children as HTMLCollectionOf<HTMLElement>).forEach(
      (card, i) => {
        const { from, transition } = cardArrival(slide, i, skipMs);
        void animate(
          card,
          {
            opacity: [from.opacity, 1],
            x: [from.x, 0],
            scale: [from.scale, 1],
          },
          transition,
        ).then(() => clear(card));
      },
    );
}

/** Sends `targets` off, toward where you came from. */
export function leaveCards(
  targets: HTMLElement[],
  to: Direction,
): Promise<void> {
  const { to: end, transition } = cardsDeparture(to);
  return animate(targets, end, transition).then(() => undefined);
}

/** Brings back at once cards that left for a page that kept them. */
export function settleCards(targets: HTMLElement[]) {
  void animate(targets, { opacity: 1, x: 0 }, { duration: 0 }).then(() =>
    targets.forEach(clear),
  );
}

export const cardsUnder = (root: Element | null) =>
  root ? Array.from(root.querySelectorAll<HTMLElement>(CARDS)) : [];

/** Plays the cards' arrival under the returned ref on mount and each time `at` moves. */
export function useCardsSlide<T extends HTMLElement>(
  slide: CardsSlide | undefined,
  at: string,
  skipMs = 0,
) {
  const ref = React.useRef<T>(null);
  const still = Boolean(useReducedMotionConfig());
  React.useLayoutEffect(() => {
    if (slide && !still && ref.current) arrive(ref.current, slide, skipMs);
  }, [slide, at, skipMs, still]);
  return { ref, still };
}

let lastOverview: SlideAt | null = null;
let skeletonAt = 0;
const noSubscribe = () => () => {};

// A skeleton the server drew is gone before hydration, so only a client-drawn one grows in.
export function useSkeletonSlide(): CardsSlide | undefined {
  const drawn = React.useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
  React.useLayoutEffect(() => {
    skeletonAt = performance.now();
    return () => void (skeletonAt = 0);
  }, []);
  return drawn ? "swap" : undefined;
}

// Ms the skeleton being replaced already grew, so its cards pick that up instead of starting over
// (a useState initializer: it has to read the skeleton before the commit removes it).
export function skeletonHandoff(): number {
  return skeletonAt ? Math.round(performance.now() - skeletonAt) : 0;
}

// The Overview grid remounts on every path change, so where it came from has to outlive it.
export function useOverviewSlide(at: SlideAt): CardsSlide | undefined {
  const [from] = React.useState(() => lastOverview);
  const { page, key, depth } = at;
  React.useEffect(() => {
    lastOverview = { page, key, depth };
    return () => {
      // Leaving the page forgets it, so coming back is an arrival.
      if (location.pathname !== page) lastOverview = null;
    };
  }, [page, key, depth]);
  return cardsSlide(from, at);
}
