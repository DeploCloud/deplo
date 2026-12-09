"use client";

import * as React from "react";
import { Loader2, type LucideIcon } from "lucide-react";
import { animate } from "motion/react";

// It keeps turning under reduced motion: it says "working", it does not decorate.
export function Spinner({
  icon: Icon = Loader2,
  spinning = true,
  duration = 1,
  className,
}: {
  icon?: LucideIcon;
  spinning?: boolean;
  /** Seconds per turn. */
  duration?: number;
  className?: string;
}) {
  const ref = React.useRef<SVGSVGElement>(null);
  React.useEffect(() => {
    const el = ref.current;
    if (!spinning || !el) return;
    const turn = animate(
      el,
      { rotate: [0, 360] },
      { duration, ease: "linear", repeat: Infinity },
    );
    return () => {
      turn.stop();
      el.style.transform = "";
    };
  }, [spinning, duration]);
  return (
    <Icon ref={ref} aria-hidden data-slot="spinner" className={className} />
  );
}
