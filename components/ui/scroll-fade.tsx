"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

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
export function useEdgeFade<T extends HTMLElement = HTMLDivElement>(
  external?: React.RefObject<T | null>,
) {
  const own = React.useRef<T>(null);
  const ref = external ?? own;
  const [edges, setEdges] = React.useState({ left: 0, right: 0 });

  const onScroll = React.useCallback(() => {
    if (!ref.current) return;
    const next = edgeFade(ref.current);
    setEdges((prev) =>
      prev.left === next.left && prev.right === next.right ? prev : next,
    );
  }, [ref]);

  React.useEffect(() => {
    onScroll();
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    // Its items too: one that grows changes what overflows without resizing the row.
    const observer = new ResizeObserver(onScroll);
    for (const node of [el, ...el.children]) observer.observe(node);
    return () => observer.disconnect();
  }, [onScroll, ref]);

  return { ref, edges, onScroll };
}

/** A row that scrolls sideways: the edge it hides fades out, never an item cut in half. */
export function ScrollFade({
  className,
  style,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  const { ref, edges, onScroll } = useEdgeFade();
  return (
    <div
      {...props}
      ref={ref}
      onScroll={onScroll}
      style={{ ...fadeMask(edges.left, edges.right), ...style }}
      className={cn("scrollbar-none overflow-x-auto", className)}
    />
  );
}
