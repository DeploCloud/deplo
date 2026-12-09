"use client";

import { motion, useReducedMotionConfig } from "motion/react";

import { cn } from "@/lib/utils";

export type StatusTone = "ok" | "warn" | "bad";

const COLOR: Record<StatusTone, string> = {
  ok: "var(--success)",
  warn: "var(--warning)",
  bad: "var(--destructive)",
};

// The wave takes 60% of a 7s loop; the rest is a pause before the next one.
function Ripple({ delay }: { delay: number }) {
  return (
    <motion.span
      className="absolute inset-[18%] rounded-full border-2 border-current motion-reduce:hidden"
      initial={{ opacity: 0 }}
      animate={{ scale: [1, 2, 2], opacity: [0.6, 0, 0] }}
      transition={{
        duration: 7,
        times: [0, 0.6, 1],
        ease: [0.2, 0.6, 0.4, 1],
        repeat: Infinity,
        delay,
      }}
    />
  );
}

// A disc that pops in, draws its check (or "!"), then keeps two rings rippling out of it.
export function StatusMark({
  tone,
  className,
}: {
  tone: StatusTone;
  className?: string;
}) {
  const still = useReducedMotionConfig();
  return (
    <span
      aria-hidden
      className={cn(
        "relative grid size-20 shrink-0 place-items-center",
        className,
      )}
      style={{ color: COLOR[tone] }}
    >
      <Ripple delay={0.6} />
      <Ripple delay={1.8} />
      <svg viewBox="0 0 80 80" className="relative size-full overflow-visible">
        <circle
          cx="40"
          cy="40"
          r="30"
          style={{ fill: `color-mix(in srgb, currentColor 16%, var(--card))` }}
        />
        <motion.g
          initial={{ scale: 0.6 }}
          animate={{ scale: 1 }}
          transition={{ duration: 0.5, ease: [0.34, 1.56, 0.64, 1] }}
        >
          <circle cx="40" cy="40" r="22" fill="currentColor" />
          <motion.path
            d={tone === "ok" ? "M30 41l7 7 14-15" : "M40 29v13M40 51v.5"}
            initial={{ pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={
              still
                ? { duration: 0 }
                : { duration: 0.45, delay: 0.3, ease: "easeOut" }
            }
            fill="none"
            stroke="var(--background)"
            strokeWidth="5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </motion.g>
      </svg>
    </span>
  );
}
