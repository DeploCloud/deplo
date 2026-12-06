import * as React from "react";

export type SlideAt = { key: string; depth: number };
export type CardsSlide = "forward" | "back";

// Deeper or level arrives from the right, shallower from the left; staying put does not move.
export function cardsSlide(
  from: SlideAt | null,
  to: SlideAt,
): CardsSlide | undefined {
  if (!from || from.key === to.key) return undefined;
  return to.depth >= from.depth ? "forward" : "back";
}

let lastOverview: SlideAt | null = null;

// The Overview grid remounts on every path change, so where it came from has to outlive it.
export function useOverviewSlide(
  key: string,
  depth: number,
): CardsSlide | undefined {
  const [from] = React.useState(() => lastOverview);
  React.useEffect(() => {
    lastOverview = { key, depth };
  }, [key, depth]);
  return cardsSlide(from, { key, depth });
}
