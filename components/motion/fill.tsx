"use client";

import { motion } from "motion/react";
import { EXPAND } from "@/components/motion/presets";

/** A bar's filled part, sliding to its new width instead of jumping. */
export function Fill({
  width,
  className,
}: {
  width: string;
  className?: string;
}) {
  return (
    <motion.div
      className={className}
      initial={false}
      animate={{ width }}
      transition={EXPAND}
    />
  );
}
