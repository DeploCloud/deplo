"use client";

import { motion, type Variants } from "motion/react";

import { EASE_OUT } from "@/components/motion/presets";

export type StepDirection = "forward" | "back";

/** How long a step takes to leave before the next one mounts. */
export const OUT_MS = 160;

const LEAVE = { duration: OUT_MS / 1000, ease: "easeIn" } as const;
const TRAVEL = "1.5rem";

/** A step leaves the way of travel and the next arrives from the opposite edge, so Back reads as Back. */
export const SLIDE: Variants = {
  enter: (dir: StepDirection) => ({
    opacity: 0,
    y: dir === "back" ? `-${TRAVEL}` : TRAVEL,
  }),
  center: { opacity: 1, y: 0, transition: { duration: 0.28, ease: EASE_OUT } },
  leave: (dir: StepDirection) => ({
    opacity: 0,
    y: dir === "back" ? TRAVEL : `-${TRAVEL}`,
    transition: LEAVE,
  }),
};

const DISSOLVE: Variants = {
  center: {
    opacity: 1,
    filter: "blur(0px)",
    transitionEnd: { filter: "none" },
  },
  leave: { opacity: 0, filter: "blur(6px)", transition: LEAVE },
};

/** A step that dissolves on its way out; key it by step, the next one brings its own arrival. */
export function SoftSwap({
  leaving,
  children,
}: {
  leaving: boolean;
  children: React.ReactNode;
}) {
  return (
    <motion.div
      variants={DISSOLVE}
      initial={false}
      animate={leaving ? "leave" : "center"}
    >
      {children}
    </motion.div>
  );
}
