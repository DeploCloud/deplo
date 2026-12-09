"use client";

import { ChevronDown, ChevronRight } from "lucide-react";
import { motion } from "motion/react";

import { EXPAND } from "@/components/motion/presets";

const Right = motion.create(ChevronRight);
const Down = motion.create(ChevronDown);

/** The chevron of something that opens in place: right turns down, down turns over. */
export function ExpandChevron({
  open,
  down = false,
  className,
}: {
  open: boolean;
  down?: boolean;
  className?: string;
}) {
  const Icon = down ? Down : Right;
  return (
    <Icon
      aria-hidden
      className={className}
      initial={false}
      animate={{ rotate: open ? (down ? 180 : 90) : 0 }}
      transition={EXPAND}
    />
  );
}
