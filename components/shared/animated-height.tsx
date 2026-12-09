"use client";

import * as React from "react";
import { motion } from "motion/react";

import { cn } from "@/lib/utils";

const GROW = { duration: 0.3, ease: "easeOut" } as const;
const SNAP = { duration: 0 };

// Inside another AnimatedHeight (every plain dialog has one) the outer one already animates.
const Animated = React.createContext(false);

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
  const [height, setHeight] = React.useState<number>();
  const measured = React.useRef<number>(undefined);
  const [growing, setGrowing] = React.useState(false);
  const [scrolls, setScrolls] = React.useState(false);

  React.useLayoutEffect(() => {
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const h = entry.borderBoxSize?.[0]?.blockSize ?? el.offsetHeight;
      if (measured.current === h) return;
      const first = measured.current === undefined;
      measured.current = h;
      setHeight(h);
      setScrolls(scroll && h > window.innerHeight * 0.75);
      if (!first) setGrowing(true);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [el, scroll]);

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
      onAnimationComplete={() => setGrowing(false)}
    >
      <div ref={setEl} className={className}>
        <Animated.Provider value>{children}</Animated.Provider>
      </div>
    </motion.div>
  );
}
