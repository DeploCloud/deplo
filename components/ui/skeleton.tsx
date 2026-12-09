"use client";

import { motion } from "motion/react";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Shimmer } from "@/components/motion/loops";
import { PULSE } from "@/components/motion/presets";

function Skeleton({
  className,
  shimmer = false,
  shimmerDelay,
  style,
}: {
  className?: string;
  style?: React.CSSProperties;
  /** A streak sweeps across instead of the whole bar blinking. */
  shimmer?: boolean;
  /** Ms; staggers a row of shimmering bars into a wave. */
  shimmerDelay?: number;
}) {
  if (shimmer)
    return (
      <div
        data-slot="skeleton"
        className={cn(
          "relative overflow-hidden rounded-md bg-muted",
          className,
        )}
        style={style}
      >
        <Shimmer delay={shimmerDelay} />
      </div>
    );
  return (
    <motion.div
      data-slot="skeleton"
      className={cn("rounded-md bg-muted", className)}
      style={style}
      {...PULSE}
    />
  );
}

/** One line box of the text it stands for: same type classes, same height. */
function TextLine({
  type,
  className,
  shimmer,
  shimmerDelay,
}: {
  type?: string;
  className?: string;
  shimmer?: boolean;
  shimmerDelay?: number;
}) {
  return (
    <div className={cn("flex h-lh items-center", type)}>
      <Skeleton
        className={cn("h-[1em]", className)}
        shimmer={shimmer}
        shimmerDelay={shimmerDelay}
      />
    </div>
  );
}

/**
 * Stand-in for dynamic content: renders it invisibly, so the box is the real one. `box` wraps an
 * element, not text. Passing `loading` (even undefined) makes it conditional: falsy shows the content.
 */
function Bone(props: {
  children: React.ReactNode;
  className?: string;
  box?: boolean;
  loading?: boolean;
}) {
  const { children, className, box } = props;
  if ("loading" in props && !props.loading) return children;
  return (
    <motion.span
      data-slot="skeleton"
      aria-hidden
      className={cn(
        "rounded-md bg-muted text-transparent select-none [&_*]:invisible",
        box && "flex w-fit",
        className,
      )}
      {...PULSE}
    >
      {children}
    </motion.span>
  );
}

/** The real field, read-only, with its value still loading. */
function InputBone({
  value = "loading value",
  className,
}: {
  value?: string;
  className?: string;
}) {
  return (
    <div className="relative" aria-hidden>
      <Input readOnly tabIndex={-1} className={className} />
      <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm max-md:text-base">
        <Bone>{value}</Bone>
      </span>
    </div>
  );
}

export { Skeleton, TextLine, Bone, InputBone };
