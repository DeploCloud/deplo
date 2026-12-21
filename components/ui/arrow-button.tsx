import * as React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** The round button every back-and-forth control wears; `small` where a header has less room. */
export function arrowButtonClass(small = false) {
  return cn(
    buttonVariants({ variant: "secondary", size: small ? "icon-sm" : "icon" }),
    "rounded-full",
    !small && "size-10",
  );
}

/** One step back or forward: name where it goes with `aria-label`. */
export function ArrowButton({
  direction,
  className,
  ...props
}: { direction: -1 | 1 } & React.ComponentProps<"button">) {
  const Icon = direction === -1 ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      {...props}
      className={cn(arrowButtonClass(), className)}
    >
      <Icon />
    </button>
  );
}
