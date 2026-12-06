"use client";

import * as React from "react";
import { ChevronDown } from "lucide-react";

import { Collapse } from "@/components/shared/collapse";
import { cn } from "@/lib/utils";
import { titleClass } from "@/components/shared/page-header";

export function AdvancedSection({
  label = "Advanced",
  summary,
  defaultOpen = false,
  className,
  children,
}: {
  label?: string;
  summary?: React.ReactNode;
  defaultOpen?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(defaultOpen);
  return (
    <div className="rounded-lg border border-border">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center justify-between gap-3 px-3 py-2.5 text-sm hover:bg-surface focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <span className="shrink-0 font-medium">{label}</span>
        <span className="flex min-w-0 items-center gap-2">
          {summary && !open && (
            <span className="truncate text-xs text-muted-foreground">
              {summary}
            </span>
          )}
          <ChevronDown
            className={cn(
              "size-4 shrink-0 transition-transform",
              open && "rotate-180",
            )}
          />
        </span>
      </button>
      <Collapse
        open={open}
        className={cn("space-y-5 border-t border-border p-4", className)}
      >
        {children}
      </Collapse>
    </div>
  );
}

export function AdvancedGroup({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-3">
      <p className={titleClass.group}>{title}</p>
      {children}
    </div>
  );
}
