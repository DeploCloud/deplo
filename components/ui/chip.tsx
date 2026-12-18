"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

/** A rounded toggle in a row of filters or tabs. */
export function Chip({
  active,
  onClick,
  label,
  icon,
  className,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  icon?: React.ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs transition-colors",
        active
          ? "border-primary/60 bg-primary-wash text-foreground"
          : "border-border bg-background text-muted-foreground hover:text-foreground",
        className,
      )}
    >
      {icon}
      {label}
    </button>
  );
}
