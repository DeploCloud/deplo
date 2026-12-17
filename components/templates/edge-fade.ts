"use client";

import * as React from "react";

const FADE = 56;

/** How many px fade on each side of a sideways scroller: none on a side with nothing more to see. */
export function edgeFade(el: {
  scrollLeft: number;
  clientWidth: number;
  scrollWidth: number;
}) {
  const fade = (hidden: number) =>
    hidden > 1 ? Math.min(FADE, Math.round(hidden)) : 0;
  return {
    left: fade(el.scrollLeft),
    right: fade(el.scrollWidth - el.clientWidth - el.scrollLeft),
  };
}

export function fadeMask(left: number, right: number): React.CSSProperties {
  if (!left && !right) return {};
  const mask = `linear-gradient(to right, transparent, black ${left}px, black calc(100% - ${right}px), transparent)`;
  return { maskImage: mask, WebkitMaskImage: mask };
}

/** Put `ref` and `onScroll` on the scroller, and `fadeMask` of its edges in its style. */
export function useEdgeFade() {
  const ref = React.useRef<HTMLDivElement>(null);
  const [edges, setEdges] = React.useState({ left: 0, right: 0 });

  const onScroll = React.useCallback(() => {
    if (!ref.current) return;
    const next = edgeFade(ref.current);
    setEdges((prev) =>
      prev.left === next.left && prev.right === next.right ? prev : next,
    );
  }, []);

  React.useEffect(() => {
    onScroll();
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(onScroll);
    observer.observe(el);
    return () => observer.disconnect();
  }, [onScroll]);

  return { ref, edges, onScroll };
}
