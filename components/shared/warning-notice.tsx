import type * as React from "react";
import { CircleX, TriangleAlert } from "lucide-react";

import { cn } from "@/lib/utils";

const TONE = {
  warning: {
    box: "border-warning/40 bg-warning-wash-strong",
    text: "text-warning",
    Icon: TriangleAlert,
  },
  destructive: {
    box: "border-destructive/40 bg-destructive-wash",
    text: "text-destructive",
    Icon: CircleX,
  },
};

export function WarningNotice({
  title,
  children,
  actions,
  tone = "warning",
}: {
  title: React.ReactNode;
  children?: React.ReactNode;
  actions?: React.ReactNode;
  tone?: keyof typeof TONE;
}) {
  const { box, text, Icon } = TONE[tone];
  return (
    <div
      className={cn(
        "flex flex-col gap-3 rounded-xl border px-4 py-3 sm:flex-row sm:items-center sm:justify-between",
        box,
      )}
    >
      <div className="flex items-start gap-2.5 text-sm">
        <Icon className={cn("mt-0.5 size-4 shrink-0", text)} />
        <div>
          <p className={cn("font-medium", text)}>{title}</p>
          {children && <p className="mt-1 text-muted-foreground">{children}</p>}
        </div>
      </div>
      {actions && (
        <div className="flex shrink-0 items-center gap-1">{actions}</div>
      )}
    </div>
  );
}
