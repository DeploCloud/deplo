// A card's hover-only control: shown on hover or focus, sliding in from the end edge.
// A CSS transition from @starting-style, since display:none has nothing to transition from.
export const HOVER_REVEAL =
  "hidden items-center transition-[opacity,translate] duration-200 group-hover:flex focus-within:flex starting:translate-x-2 starting:opacity-0";
