"use client";

import { motion } from "motion/react";

import { cn } from "@/lib/utils";

/** A live dot's ripple. Sits inside a `relative` dot; the colour comes from `className`. */
export function Ping({ className }: { className?: string }) {
  return (
    <motion.span
      aria-hidden
      className={cn(
        "absolute inline-flex size-full rounded-full motion-reduce:hidden",
        className,
      )}
      animate={{ scale: [1, 2, 2], opacity: [0.7, 0, 0] }}
      transition={{
        duration: 1,
        times: [0, 0.75, 1],
        ease: [0, 0, 0.2, 1],
        repeat: Infinity,
      }}
    />
  );
}

const STREAK = {
  foreground:
    "bg-[linear-gradient(90deg,transparent,color-mix(in_oklab,var(--foreground)_var(--skeleton-shimmer),transparent),transparent)]",
  // --primary is near-foreground in both themes, so a streak over a fill sweeps in its own ink.
  primary:
    "bg-[linear-gradient(90deg,transparent,color-mix(in_oklab,var(--primary-foreground)_45%,transparent),transparent)]",
};

/** A highlight sweeping across a `relative overflow-hidden` box that is still working. */
export function Shimmer({
  tone = "foreground",
  delay = 0,
}: {
  tone?: keyof typeof STREAK;
  delay?: number;
}) {
  return (
    <motion.span
      aria-hidden
      className={cn("pointer-events-none absolute inset-0", STREAK[tone])}
      initial={{ x: "-100%" }}
      animate={{ x: "100%" }}
      transition={{
        duration: 1.6,
        ease: "easeInOut",
        repeat: Infinity,
        delay: delay / 1000,
      }}
    />
  );
}
