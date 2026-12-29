"use client";

import { Cpu, HardDrive, MemoryStick } from "lucide-react";
import { useTranslations } from "next-intl";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Bone } from "@/components/ui/skeleton";
import type { ServerUsage } from "@/lib/types/server";
import { useFormats } from "@/lib/i18n/format";
import { pct } from "./overview-tab";

export function UsageTiles({
  usage,
  loading,
}: {
  usage: ServerUsage | null;
  loading: boolean;
}) {
  const t = useTranslations("servers");
  const f = useFormats();
  const tiles = [
    {
      icon: Cpu,
      label: t("usage.cpu"),
      value: usage ? `${Math.round(usage.cpu)}%` : "-",
      of: usage ? t("overview.ofCores", { count: usage.cores }) : "",
      percent: usage?.cpu ?? 0,
    },
    {
      icon: MemoryStick,
      label: t("usage.memory"),
      value: usage ? f.bytes(usage.memUsed) : "-",
      of: usage ? t("overview.of", { total: f.bytes(usage.memTotal) }) : "",
      percent: usage ? pct(usage.memUsed, usage.memTotal) : 0,
    },
    {
      icon: HardDrive,
      label: t("usage.disk"),
      value: usage ? f.bytes(usage.diskUsed) : "-",
      of: usage ? t("overview.of", { total: f.bytes(usage.diskTotal) }) : "",
      percent: usage ? pct(usage.diskUsed, usage.diskTotal) : 0,
    },
  ];
  return (
    <Card className="grid divide-y divide-border sm:grid-cols-3 sm:divide-x sm:divide-y-0">
      {tiles.map((tile) => (
        <div key={tile.label} className="space-y-3 p-5">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <tile.icon className="size-3.5" />
            {tile.label}
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-2xl font-semibold tabular-nums">
              <Bone loading={loading}>{tile.value}</Bone>
            </span>
            <span className="text-xs text-muted-foreground">{tile.of}</span>
          </div>
          <Progress
            value={usage ? Math.max(tile.percent, 1) : 0}
            aria-label={tile.label}
            className="h-1.5"
          />
        </div>
      ))}
    </Card>
  );
}
