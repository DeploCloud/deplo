"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { useInitialCaretAtEnd } from "@/components/ui/use-initial-caret-at-end";

const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, type, ...props }, ref) => {
    const caretRef = useInitialCaretAtEnd<HTMLInputElement>(ref);
    return (
      <input
        type={type}
        className={cn(
          "flex h-9 w-full rounded-lg border border-transparent bg-field px-3 py-1 text-sm transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 max-md:h-11 max-md:text-base",
          // A flex date field leaves its picker icon right after the text, mid-field.
          /^(date|time|month|week)/.test(type ?? "") && "block",
          className,
        )}
        ref={caretRef}
        {...props}
      />
    );
  },
);
Input.displayName = "Input";

export { Input };
