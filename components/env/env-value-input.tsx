"use client";

import * as React from "react";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

/** One line until the value has more: a plain input drops the line breaks of a pasted key or certificate. */
export function EnvValueInput({
  value,
  className,
  ...props
}: Omit<React.ComponentProps<typeof Textarea>, "value"> & { value: string }) {
  const lines = value.split("\n").length;
  return (
    <Textarea
      value={value}
      rows={Math.min(6, lines)}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing)
          return;
        e.preventDefault();
        e.currentTarget.form?.requestSubmit();
      }}
      spellCheck={false}
      className={cn(
        "min-h-0 resize-none rounded-lg py-[7px] whitespace-pre max-md:py-[9px]",
        lines === 1 && "h-8 overflow-hidden max-md:h-11",
        className,
      )}
      {...props}
    />
  );
}
