import * as React from "react";

export type SlideAt = { page: string; key: string; depth: number };
export type CardsSlide = "forward" | "back" | "swap";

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

let lastOverview: SlideAt | null = null;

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
