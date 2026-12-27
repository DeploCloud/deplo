import * as React from "react";

import { Progress } from "@/components/ui/progress";

export function UsageMeter({
  icon: Icon,
  label,
  value,
  percent,
  barClassName,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  percent: number;
  barClassName?: string;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <Icon className="size-3.5" />
          {label}
        </span>
        <span className="tabular-nums">{value}</span>
      </div>
      <Progress
        value={value === "-" || percent <= 0 ? 0 : Math.max(percent, 1)}
        aria-label={label}
        className="h-1.5"
        indicatorClassName={barClassName}
      />
    </div>
  );
}
