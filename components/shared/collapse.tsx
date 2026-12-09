"use client";

import * as React from "react";
import { motion } from "motion/react";

import { EXPAND } from "@/components/motion/presets";

// Stays mounted when closed, so what is inside keeps its state.
export function Collapse({
  open,
  className,
  children,
}: {
  open: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <motion.div
      inert={!open}
      className="overflow-hidden"
      initial={false}
      animate={{ height: open ? "auto" : 0 }}
      transition={EXPAND}
    >
      <div className={className}>{children}</div>
    </motion.div>
  );
}
