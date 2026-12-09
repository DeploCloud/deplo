"use client";

import { Slot } from "@radix-ui/react-slot";
import { motion, type Transition } from "motion/react";

import { pulse } from "@/components/motion/presets";

const MotionSlot = motion.create(Slot);

/** Blinks its one child (an element or a ref-forwarding component) while it stands in for something loading. */
export function Pulse({
  active = true,
  from = 1,
  delay = 0,
  children,
}: {
  active?: boolean;
  /** The child's own resting opacity. */
  from?: number;
  /** Ms before the first blink, to stagger a column of them into a wave. */
  delay?: number;
  children: React.ReactNode;
}) {
  const blink = pulse(from);
  return (
    <MotionSlot
      animate={active ? blink.animate : { opacity: from }}
      transition={
        active
          ? { ...(blink.transition as Transition), delay: delay / 1000 }
          : { duration: 0.2 }
      }
    >
      {children}
    </MotionSlot>
  );
}
