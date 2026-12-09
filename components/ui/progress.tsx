"use client";

import * as React from "react";
import * as ProgressPrimitive from "@radix-ui/react-progress";
import { motion } from "motion/react";
import { cn } from "@/lib/utils";
import { Shimmer } from "@/components/motion/loops";

const FILL = { duration: 0.15, ease: "easeOut" } as const;

const Progress = React.forwardRef<
  React.ElementRef<typeof ProgressPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof ProgressPrimitive.Root> & {
    indicatorClassName?: string;
    /** Still running: a streak sweeps across the fill. */
    working?: boolean;
  }
>(({ className, value, indicatorClassName, working, ...props }, ref) => (
  <ProgressPrimitive.Root
    ref={ref}
    className={cn(
      "relative h-2 w-full overflow-hidden rounded-full bg-secondary",
      className,
    )}
    {...props}
  >
    <ProgressPrimitive.Indicator asChild>
      <motion.div
        className={cn("h-full w-full flex-1 bg-primary", indicatorClassName)}
        initial={false}
        animate={{ x: `-${100 - (value || 0)}%` }}
        transition={FILL}
      />
    </ProgressPrimitive.Indicator>
    {working && <Shimmer tone="primary" />}
  </ProgressPrimitive.Root>
));
Progress.displayName = ProgressPrimitive.Root.displayName;

export { Progress };
