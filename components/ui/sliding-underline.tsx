"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { motion, type Transition } from "motion/react";

const useIsoLayoutEffect =
  typeof window !== "undefined" ? React.useLayoutEffect : React.useEffect;

const SLIDE = { duration: 0.3, ease: [0.25, 1, 0.5, 1] } as const;

// Drawn inside the item, so it never lands on the container's border or on a neighbour.
export const SLIDING_ITEM_FOCUS =
  "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:ring-offset-0 focus-visible:outline-none";

export interface SlideRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export function useSlidingRect(
  containerRef: React.RefObject<HTMLElement | null>,
  getActive: () => HTMLElement | null,
  deps: React.DependencyList,
  watchAttributes = false,
): SlideRect | null {
  const [rect, setRect] = React.useState<SlideRect | null>(null);

  useIsoLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const measure = () => {
      const el = getActive();
      if (!el) {
        setRect((prev) => (prev === null ? prev : null));
        return;
      }
      const c = container.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const scale = c.width / container.offsetWidth || 1;
      // The indicator is positioned from inside the container's border, not its edge.
      const next: SlideRect = {
        top:
          (r.top - c.top) / scale - container.clientTop + container.scrollTop,
        left:
          (r.left - c.left) / scale -
          container.clientLeft +
          container.scrollLeft,
        width: r.width / scale,
        height: r.height / scale,
      };
      setRect((prev) =>
        prev &&
        prev.top === next.top &&
        prev.left === next.left &&
        prev.width === next.width &&
        prev.height === next.height
          ? prev
          : next,
      );
    };

    measure();

    const ro = new ResizeObserver(measure);
    ro.observe(container);

    let mo: MutationObserver | undefined;
    if (watchAttributes) {
      mo = new MutationObserver(measure);
      mo.observe(container, {
        subtree: true,
        attributes: true,
        attributeFilter: [
          "data-state",
          "data-active",
          "aria-pressed",
          "aria-selected",
          "aria-current",
        ],
      });
    }

    return () => {
      ro.disconnect();
      mo?.disconnect();
    };
  }, deps);

  return rect;
}

function SlidingIndicator({
  rect,
  className,
  underline = false,
  transition = SLIDE,
}: {
  rect: SlideRect | null;
  className?: string;
  underline?: boolean;
  transition?: Transition;
}) {
  // The first place it lands is not a move: it appears there. An item that only
  // resizes (its own content animating) is followed frame by frame, not chased.
  const [prev, setPrev] = React.useState(rect);
  const [moves, setMoves] = React.useState(false);
  if (rect !== prev) {
    setPrev(rect);
    setMoves(
      !!prev &&
        !!rect &&
        (moves ||
          Math.abs(prev.left - rect.left) > 1 ||
          Math.abs(prev.top - rect.top) > 1),
    );
  }
  const target = rect
    ? {
        x: rect.left,
        width: rect.width,
        opacity: 1,
        ...(underline ? {} : { y: rect.top, height: rect.height }),
      }
    : { opacity: 0 };

  return (
    <motion.span
      aria-hidden
      className={cn(
        "pointer-events-none absolute left-0",
        underline
          ? "bottom-0 h-0.5 rounded-full bg-foreground"
          : "top-0 z-0 rounded-md bg-sidebar-accent",
        className,
      )}
      initial={{ opacity: 0 }}
      animate={target}
      transition={moves ? transition : { duration: 0 }}
      onAnimationComplete={() => setMoves(false)}
    />
  );
}

export function SlidingUnderline({
  rect,
  className,
}: {
  rect: SlideRect | null;
  className?: string;
}) {
  return <SlidingIndicator rect={rect} className={className} underline />;
}

export function SlidingBackground(props: {
  rect: SlideRect | null;
  className?: string;
  transition?: Transition;
}) {
  return <SlidingIndicator {...props} />;
}
