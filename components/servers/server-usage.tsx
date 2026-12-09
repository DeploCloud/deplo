import * as React from "react";
import { Cpu, HardDrive, MemoryStick } from "lucide-react";
import { useTranslations } from "next-intl";

import { Progress } from "@/components/ui/progress";
import { cn, formatBytes } from "@/lib/utils";
import type { ServerUsage } from "@/lib/types/server";

const pct = (used: number, total: number) =>
  total > 0 ? Math.min(100, (used / total) * 100) : 0;
const round = (n: number) =>
  n >= 10 ? Math.round(n) : Math.round(n * 10) / 10;

export function UsageMeter({
  icon: Icon,
  label,
  value,
  percent,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  percent: number;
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
        value={value === "-" ? 0 : Math.max(percent, 1)}
        aria-label={label}
        className="h-1.5"
      />
    </div>
  );
}

/** CPU, memory and disk of one server; empty with "-" before any reading. */
export function UsageMeters({
  usage,
  className,
}: {
  usage: ServerUsage | null;
  className?: string;
}) {
  const t = useTranslations("servers.usage");
  return (
    <div className={cn("space-y-3", className)}>
      <UsageMeter
        icon={Cpu}
        label={t("cpu")}
        value={
          usage
            ? t("cpuOfCores", { pct: round(usage.cpu), cores: usage.cores })
            : "-"
        }
        percent={usage?.cpu ?? 0}
      />
      <UsageMeter
        icon={MemoryStick}
        label={t("memory")}
        value={
          usage
            ? t("usedOf", {
                used: formatBytes(usage.memUsed),
                total: formatBytes(usage.memTotal),
              })
            : "-"
        }
        percent={usage ? pct(usage.memUsed, usage.memTotal) : 0}
      />
      <UsageMeter
        icon={HardDrive}
        label={t("disk")}
        value={
          usage
            ? t("usedOf", {
                used: formatBytes(usage.diskUsed),
                total: formatBytes(usage.diskTotal),
              })
            : "-"
        }
        percent={usage ? pct(usage.diskUsed, usage.diskTotal) : 0}
      />
    </div>
  );
}
