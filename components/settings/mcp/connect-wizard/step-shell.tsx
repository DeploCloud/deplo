"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

export function StepShell({
  mark,
  title,
  lead,
  children,
  action,
  fill = false,
}: {
  mark?: React.ReactNode;
  title: string;
  lead: string;
  children: React.ReactNode;
  action?: React.ReactNode;
  /** Takes the height its column has left. */
  fill?: boolean;
}) {
  return (
    <div className={cn("flex flex-col items-start gap-5", fill && "xl:flex-1")}>
      <div>
        {mark ? <span className="mb-3 flex">{mark}</span> : null}
        <h2 className="text-base font-semibold lg:text-lg">{title}</h2>
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">{lead}</p>
      </div>
      {children}
      {action ? (
        <div className="flex w-full flex-wrap items-center justify-end gap-3">
          {action}
        </div>
      ) : null}
    </div>
  );
}
