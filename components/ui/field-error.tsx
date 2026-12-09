"use client";

import * as React from "react";

import { Collapse } from "@/components/shared/collapse";
import { cn } from "@/lib/utils";

export const invalidField = "rounded-b-none border-destructive/40";

export const fieldControl = "focus-visible:ring-0 focus-visible:ring-offset-0";

function FieldError({ children }: { children?: string | null }) {
  return (
    <Collapse open={Boolean(children)}>
      <p className="rounded-b-lg border border-t-0 border-destructive/40 bg-destructive-wash-strong px-3 pt-1.5 pb-2 text-xs text-destructive">
        {children}
      </p>
    </Collapse>
  );
}

export function Field({
  error,
  className,
  children,
}: {
  error?: string | null;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "rounded-lg ring-offset-background focus-within:ring-2 focus-within:ring-offset-1",
        error ? "focus-within:ring-destructive/50" : "focus-within:ring-ring",
        className,
      )}
    >
      {children}
      <FieldError>{error}</FieldError>
    </div>
  );
}
