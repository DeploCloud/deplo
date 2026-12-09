"use client";

import * as React from "react";
import { animate, useReducedMotionConfig } from "motion/react";

// On for the first half of the beat, off for the second: a terminal cursor's step.
const BLINK = (p: number) => (p < 0.5 ? 0 : 1);

/** The wordmark's "_", blinking like a waiting terminal cursor while the logo is hovered. */
export function LogoCursor({ d }: { d: string }) {
  const ref = React.useRef<SVGPathElement>(null);
  const still = useReducedMotionConfig();

  React.useEffect(() => {
    const path = ref.current;
    const logo = path?.ownerSVGElement;
    if (!path || !logo || still) return;
    let blink: ReturnType<typeof animate> | undefined;
    const start = () => {
      blink = animate(
        path,
        { opacity: [1, 0] },
        { duration: 1.06, ease: BLINK, repeat: Infinity },
      );
    };
    const stop = () => {
      blink?.stop();
      path.style.removeProperty("opacity");
    };
    logo.addEventListener("pointerenter", start);
    logo.addEventListener("pointerleave", stop);
    return () => {
      stop();
      logo.removeEventListener("pointerenter", start);
      logo.removeEventListener("pointerleave", stop);
    };
  }, [still]);

  return <path ref={ref} d={d} fill="currentColor" />;
}
