"use client";

import { motion, useReducedMotion } from "motion/react";

import type { Move } from "@/components/art/moves";

const first = (frames: Move["animate"]) =>
  Object.fromEntries(
    Object.entries(frames).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  );

/** Plays `move` on its children, or rests on the move's still frame when motion is reduced. */
export function Moving({
  move: { name, initial, animate, transition, still },
  children,
}: {
  move: Move;
  children: React.ReactNode;
}) {
  const reduce = useReducedMotion();
  return (
    <motion.g
      data-move={name}
      data-move-delay={Number(transition.delay ?? 0) || undefined}
      // One first frame on the server and the client, reduced or not.
      initial={initial ?? first(animate)}
      animate={reduce ? still : animate}
      transition={reduce ? { duration: 0 } : transition}
    >
      {children}
    </motion.g>
  );
}
