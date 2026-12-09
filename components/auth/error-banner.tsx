"use client";

import { AlertCircle } from "lucide-react";
import { Collapse } from "@/components/shared/collapse";
import { cn } from "@/lib/utils";

export function ErrorBanner({
  error,
  action,
  className,
}: {
  error: string | null;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <Collapse open={Boolean(error)}>
      <div
        role="alert"
        className={cn(
          "flex items-center gap-2 rounded-xl border border-destructive/40 bg-destructive-wash-strong px-3 py-2 text-sm text-destructive",
          className,
        )}
      >
        <AlertCircle className="size-4 shrink-0" />
        <span className="min-w-0 flex-1">{error}</span>
        {action}
      </div>
    </Collapse>
  );
}
