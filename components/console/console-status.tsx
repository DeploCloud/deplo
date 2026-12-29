"use client";

import { cn } from "@/lib/utils";
import { Pulse } from "@/components/motion/pulse";

export function ConsoleStatus({
  label,
  tone,
  pulse,
}: {
  label: string;
  tone: "good" | "bad" | "idle";
  pulse?: boolean;
}) {
  return (
    <span
      className={cn(
        "flex shrink-0 items-center gap-1.5 text-[11px]",
        tone === "good"
          ? "text-[var(--success)]"
          : tone === "bad"
            ? "text-destructive"
            : "text-muted-foreground",
      )}
    >
      <Pulse active={pulse}>
        <span
          className={cn(
            "size-1.5 rounded-full",
            tone === "good"
              ? "bg-[var(--success)]"
              : tone === "bad"
                ? "bg-destructive"
                : "bg-ring",
          )}
        />
      </Pulse>
      {label}
    </span>
  );
}
