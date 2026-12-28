"use client";

import { motion } from "motion/react";

// Three blobs drifting out and back, each on its own beat so they never line up.
const BLOBS = [
  {
    at: "-start-[8%] -bottom-[58%]",
    size: 46,
    x: "12%",
    y: "-8%",
    scale: [1, 1.18],
    seconds: 16,
  },
  {
    at: "start-[26%] -bottom-[66%]",
    size: 52,
    x: "-14%",
    y: "-5%",
    scale: [1.05, 0.9],
    seconds: 21,
  },
  {
    at: "-end-[10%] -bottom-[56%]",
    size: 44,
    x: "-10%",
    y: "-11%",
    scale: [0.95, 1.2],
    seconds: 18,
  },
] as const;

/** The light under Deplo's logo, sized on the screen (vw) or on the box it is in (cqw). */
export function LogoGlow({ unit, blur }: { unit: "vw" | "cqw"; blur: string }) {
  return BLOBS.map(({ at, size, x, y, scale: [rest, peak], seconds }) => (
    <motion.span
      key={at}
      className={`absolute rounded-full bg-foreground opacity-[0.08] will-change-transform ${at}`}
      style={{
        width: `${size}${unit}`,
        height: `${size}${unit}`,
        filter: `blur(${blur})`,
      }}
      initial={{ scale: rest }}
      animate={{
        x: ["0%", x, "0%"],
        y: ["0%", y, "0%"],
        scale: [rest, peak, rest],
      }}
      transition={{ duration: seconds, ease: "easeInOut", repeat: Infinity }}
    />
  ));
}
