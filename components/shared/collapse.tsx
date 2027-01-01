"use client";

import * as React from "react";
import { AnimatePresence, motion } from "motion/react";

import { EXPAND } from "@/components/motion/presets";

// Stays mounted when closed, so what is inside keeps its state; `lazy` mounts it only while
// open, for a field that takes the focus as it appears.
export function Collapse({
  open,
  lazy = false,
  className,
  children,
}: {
  open: boolean;
  lazy?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  if (lazy)
    return (
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            className="overflow-hidden"
            initial={{ height: 0 }}
            animate={{ height: "auto" }}
            exit={{ height: 0 }}
            transition={EXPAND}
          >
            <div className={className}>{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    );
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
