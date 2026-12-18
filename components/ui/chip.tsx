"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

/** A rounded toggle in a row of filters or tabs. */
export function Chip({
  active,
  onClick,
  label,
  icon,
  size = "default",
  className,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  icon?: React.ReactNode;
  /** `lg` fits a 20px colour icon. */
  size?: "default" | "lg";
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "flex shrink-0 cursor-pointer items-center rounded-full border transition-colors",
        size === "lg"
          ? "h-10 gap-2 ps-2.5 pe-4 text-sm"
          : "h-8 gap-1.5 px-3 text-xs",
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
