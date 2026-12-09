"use client";

import * as React from "react";
import { motion, type MotionProps } from "motion/react";

import { EASE_OUT } from "@/components/motion/presets";

const HIDDEN = { opacity: 0, filter: "blur(8px)" };
const SHOWN = {
  opacity: 1,
  filter: "blur(0px)",
  transitionEnd: { filter: "none" },
};
const LAND = { duration: 0.45, ease: EASE_OUT };
const BEAT = 0.045;

/** Out of a blur, in place: for what is pinned to the viewport, where travel reads as drift. */
export const BLUR_IN: MotionProps = {
  initial: HIDDEN,
  animate: SHOWN,
  transition: LAND,
};

/** Up out of a blur, `delay` seconds in. */
export function softIn(delay = 0): MotionProps {
  return {
    initial: { ...HIDDEN, y: "0.75rem" },
    animate: { ...SHOWN, y: 0 },
    transition: { ...LAND, delay },
  };
}

export function SoftIn({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <motion.div className={className} {...softIn()}>
      {children}
    </motion.div>
  );
}

/** Each child arrives softly a beat after the one before; from the ninth on, together. */
export function Stagger({
  active = true,
  children,
}: {
  active?: boolean;
  children: React.ReactNode;
}) {
  if (!active) return children;
  return React.Children.toArray(children).map((child, i) => (
    <motion.div
      key={React.isValidElement(child) ? child.key : i}
      {...softIn(Math.min(i, 8) * BEAT)}
    >
      {child}
    </motion.div>
  ));
}
