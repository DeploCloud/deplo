"use client";

import {
  AnimatePresence,
  motion,
  useIsPresent,
  type HTMLMotionProps,
} from "motion/react";
import { FLOAT_IN } from "@/components/motion/presets";
import { cn } from "@/lib/utils";

// Inert while it leaves, so a click on the fading pill acts on nothing.
export function FloatingPill({ className, ...props }: HTMLMotionProps<"div">) {
  const present = useIsPresent();
  return (
    <motion.div
      {...FLOAT_IN}
      inert={!present}
      className={cn(
        "glass pointer-events-auto flex items-center gap-1 rounded-full border border-border bg-popover/95 py-1.5 ps-4 pe-1.5 shadow-lg backdrop-blur supports-[backdrop-filter]:bg-popover/80",
        className,
      )}
      {...props}
    />
  );
}

// Bottom-centred: above the phone's tab bar, and above the save bar while it shows.
export function FloatingBar({
  open,
  ...props
}: HTMLMotionProps<"div"> & { open: boolean }) {
  return (
    <AnimatePresence>
      {open && (
        <div
          key="floating-bar"
          className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--floating-bar-bottom)+var(--save-bar-room))] z-40 flex justify-center px-4"
        >
          <FloatingPill {...props} />
        </div>
      )}
    </AnimatePresence>
  );
}
