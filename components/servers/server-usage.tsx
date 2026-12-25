import * as React from "react";
import { Cpu, HardDrive, MemoryStick } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import type { ServerUsage } from "@/lib/types/server";
import { useFormats } from "@/lib/i18n/format";

const pct = (used: number, total: number) =>
  total > 0 ? Math.min(100, (used / total) * 100) : 0;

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

/** CPU, memory and disk of one server; empty with "-" before any reading. */
export function UsageMeters({
  usage,
  className,
}: {
  usage: ServerUsage | null;
  className?: string;
}) {
  const t = useTranslations("servers.usage");
  const f = useFormats();
  const format = useFormatter();
  return (
    <div className={cn("space-y-3", className)}>
      <UsageMeter
        icon={Cpu}
        label={t("cpu")}
        value={
          usage
            ? t("cpuOfCores", {
                pct: format.number(usage.cpu, {
                  maximumFractionDigits: usage.cpu >= 10 ? 0 : 1,
                }),
                cores: usage.cores,
              })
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
                used: f.bytes(usage.memUsed),
                total: f.bytes(usage.memTotal),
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
                used: f.bytes(usage.diskUsed),
                total: f.bytes(usage.diskTotal),
              })
            : "-"
        }
        percent={usage ? pct(usage.diskUsed, usage.diskTotal) : 0}
      />
    </div>
  );
}
