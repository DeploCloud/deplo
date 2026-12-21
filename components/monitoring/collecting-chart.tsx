"use client";

import * as React from "react";
import { motion, useReducedMotion, type Transition } from "motion/react";

import { Ping } from "@/components/motion/loops";
import { areaPath, linePath } from "@/lib/monitoring/chart-geometry";

// The ghost line's shape, as a fraction of the plot's height from the top.
const WAVE = [
  0.62, 0.5, 0.56, 0.4, 0.47, 0.32, 0.4, 0.26, 0.36, 0.3, 0.38, 0.3,
];
const SWEEP: Transition = {
  duration: 3,
  times: [0, 0.75, 1],
  ease: ["easeInOut", "linear"],
  repeat: Infinity,
  repeatDelay: 0.3,
};

/** What a chart shows before its second sample: a ghost line drawn by a sweeping cursor. */
export function CollectingChart({
  width,
  height,
  plot,
  color,
  label,
}: {
  width: number;
  height: number;
  plot: { x: number; y: number; w: number; h: number };
  color: string;
  label: string;
}) {
  const still = useReducedMotion();
  const id = React.useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const { x, y, w, h } = plot;
  const wave = WAVE.map((f, i) => ({
    x: x + (i / (WAVE.length - 1)) * w,
    y: y + f * h,
  }));
  const columns = Math.max(3, Math.floor(w / 90));

  return (
    <div className="relative" style={{ height }}>
      {width > 0 && (
        <svg width={width} height={height} className="block" aria-hidden>
          <defs>
            <linearGradient id={`${id}-fill`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.22} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
            <clipPath id={`${id}-clip`}>
              <motion.rect
                x={x}
                y={y}
                height={h}
                initial={{ width: still ? w : 0 }}
                animate={still ? { width: w } : { width: [0, w, w] }}
                transition={still ? { duration: 0 } : SWEEP}
              />
            </clipPath>
          </defs>

          {[0, 0.25, 0.5, 0.75, 1].map((f) => (
            <line
              key={f}
              x1={x}
              x2={x + w}
              y1={y + f * h}
              y2={y + f * h}
              className="stroke-border"
              strokeWidth={1}
              shapeRendering="crispEdges"
            />
          ))}
          {Array.from({ length: columns - 1 }, (_, i) => (
            <line
              key={i}
              x1={x + ((i + 1) / columns) * w}
              x2={x + ((i + 1) / columns) * w}
              y1={y}
              y2={y + h}
              className="stroke-border/60"
              strokeWidth={1}
              shapeRendering="crispEdges"
            />
          ))}

          <motion.g
            clipPath={`url(#${id}-clip)`}
            animate={still ? undefined : { opacity: [1, 1, 0] }}
            transition={SWEEP}
          >
            <path d={areaPath(wave, y + h)} fill={`url(#${id}-fill)`} />
            <path
              d={linePath(wave)}
              fill="none"
              stroke={color}
              strokeOpacity={0.75}
              strokeWidth={2}
              strokeDasharray="2 6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </motion.g>

          {!still && (
            <motion.line
              x1={x}
              x2={x}
              y1={y}
              y2={y + h}
              stroke={color}
              strokeOpacity={0.5}
              strokeWidth={1}
              animate={{ x: [0, w, w], opacity: [1, 1, 0] }}
              transition={SWEEP}
            />
          )}
        </svg>
      )}
      <p className="absolute inset-x-0 bottom-0 flex h-6 items-center justify-center gap-2 text-xs text-muted-foreground">
        <span className="relative flex size-1.5" style={{ color }}>
          <Ping className="bg-current" />
          <span className="relative inline-flex size-1.5 rounded-full bg-current" />
        </span>
        {label}
      </p>
    </div>
  );
}
