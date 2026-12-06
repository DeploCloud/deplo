import * as React from "react";

export type SlideAt = { key: string; depth: number };
export type CardsSlide = "forward" | "back" | "swap";

// Deeper or level arrives from the right, shallower from the left; staying put does not move.
export function cardsSlide(
  from: SlideAt | null,
  to: SlideAt,
): CardsSlide | undefined {
  if (!from || from.key === to.key) return undefined;
  return to.depth >= from.depth ? "forward" : "back";
}

// Another team's cards have no direction to come from: they only grow in.
export function teamSwap(
  from: string | null,
  to: string | null,
): CardsSlide | undefined {
  return from && to && from !== to ? "swap" : undefined;
}

// Switching team remounts the dashboard and a drill-in remounts the grid, so both outlive them here.
let lastTeam: string | null = null;
let lastOverview: SlideAt | null = null;

export function useTeamSwap(team: string | null): CardsSlide | undefined {
  const [from] = React.useState(() => lastTeam);
  React.useEffect(() => {
    if (team) lastTeam = team;
  }, [team]);
  return teamSwap(from, team);
}

export function useOverviewSlide(
  team: string | null,
  key: string,
  depth: number,
): CardsSlide | undefined {
  const swap = useTeamSwap(team);
  const [from] = React.useState(() => lastOverview);
  React.useEffect(() => {
    lastOverview = { key, depth };
  }, [key, depth]);
  return swap ?? cardsSlide(from, { key, depth });
}
