"use client";

import { motion, type HTMLMotionProps } from "motion/react";
import { FLOAT_IN } from "@/components/motion/presets";
import { cn } from "@/lib/utils";

// A bottom-centred bar: above the phone's tab bar, and above the save bar while it shows.
export const FLOATING_BAR =
  "pointer-events-none fixed inset-x-0 bottom-[calc(var(--floating-bar-bottom)+var(--save-bar-room))] z-40 flex justify-center px-4";

export const FLOATING_PILL =
  "pointer-events-auto flex items-center gap-1 rounded-full border border-border bg-popover/95 py-1.5 ps-4 pe-1.5 shadow-lg backdrop-blur supports-[backdrop-filter]:bg-popover/80";

export function FloatingPill({ className, ...props }: HTMLMotionProps<"div">) {
  return (
    <div className={FLOATING_BAR}>
      <motion.div
        {...FLOAT_IN}
        className={cn(FLOATING_PILL, className)}
        {...props}
      />
    </div>
  );
}
