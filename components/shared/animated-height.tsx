"use client";

import * as React from "react";
import { animate, motion, useMotionValue } from "motion/react";

import { cn } from "@/lib/utils";

const GROW = { duration: 0.3, ease: "easeOut" } as const;
const SNAP = { duration: 0 };
export const QUICK = { duration: 0.2, ease: [0.25, 1, 0.5, 1] } as const;

// Inside another AnimatedHeight (every plain dialog has one) the outer one already animates.
const Animated = React.createContext(false);

/** False inside a tab hidden with display: none, whose zero is not a size to grow back from. */
export const laidOut = (el: Pick<Element, "getClientRects">) =>
  el.getClientRects().length > 0;

// The content's size along one axis; `growing` from the second size on, until the animation lands.
function useGrowingSize(
  el: HTMLElement | null,
  axis: "blockSize" | "inlineSize",
  seedEmpty = false,
) {
  const [size, setSize] = React.useState<number>();
  const measured = React.useRef<number>(undefined);
  const [growing, setGrowing] = React.useState(false);
  const landed = React.useCallback(() => setGrowing(false), []);

  React.useLayoutEffect(() => {
    if (!el) return;
    const offset = () =>
      axis === "blockSize" ? el.offsetHeight : el.offsetWidth;
    // An observer never reports a box that starts empty, so its first content would count as the start.
    if (
      seedEmpty &&
      measured.current === undefined &&
      offset() === 0 &&
      laidOut(el)
    ) {
      measured.current = 0;
      setSize(0);
    }
    const ro = new ResizeObserver(([entry]) => {
      if (!laidOut(el)) return;
      const s = entry.borderBoxSize?.[0]?.[axis] ?? offset();
      if (measured.current === s) return;
      const first = measured.current === undefined;
      measured.current = s;
      setSize(s);
      if (!first) setGrowing(true);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [el, axis, seedEmpty]);

  return { size, growing, landed };
}

export function AnimatedHeight({
  children,
  className,
  scroll = true,
}: {
  children: React.ReactNode;
  className?: string;
  scroll?: boolean;
}) {
  const nested = React.useContext(Animated);
  const [el, setEl] = React.useState<HTMLDivElement | null>(null);
  const { size: height, growing, landed } = useGrowingSize(el, "blockSize");
  const scrolls =
    scroll && height !== undefined && height > window.innerHeight * 0.75;

  if (nested) return <div className={className}>{children}</div>;

  return (
    <motion.div
      className={cn(
        scrolls
          ? "focus-safe-scroll max-h-[75vh] overflow-y-auto"
          : growing
            ? "overflow-hidden"
            : "overflow-visible",
      )}
      initial={false}
      animate={height === undefined ? undefined : { height }}
      transition={growing ? GROW : SNAP}
      onAnimationComplete={landed}
    >
      <div ref={setEl} className={className}>
        <Animated.Provider value>{children}</Animated.Provider>
      </div>
    </motion.div>
  );
}

export function AnimatedWidth({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const [el, setEl] = React.useState<HTMLSpanElement | null>(null);
  const { size, growing, landed } = useGrowingSize(el, "inlineSize", true);
  // A value of our own: the animate prop never writes a width that did not change, so 0 would stay "auto".
  const width = useMotionValue<number | "auto">("auto");

  React.useLayoutEffect(() => {
    if (size === undefined) return;
    if (!growing) return width.jump(size);
    let live = true;
    const run = animate(width, size, QUICK);
    run.then(() => live && landed());
    return () => {
      live = false;
      run.stop();
    };
  }, [size, growing, width, landed]);

  return (
    <motion.span className="flex overflow-hidden" style={{ width }}>
      <span ref={setEl} className={cn("flex w-max shrink-0", className)}>
        {children}
      </span>
    </motion.span>
  );
}
