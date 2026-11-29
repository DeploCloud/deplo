"use client";

import { MetricTabs } from "@/components/monitoring/metric-panel";
import { Skeleton, TextLine } from "@/components/ui/skeleton";

/** The live dashboard's body once metrics stream: status line, four tabs, one chart. */
export function ContainerMonitoringSkeleton() {
  return (
    <div className="space-y-5" aria-busy>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Skeleton className="size-2 rounded-full" />
          <TextLine type="text-xs" className="w-[5.5rem]" />
        </div>
        <Skeleton className="h-[30px] w-[213px] rounded-lg" />
      </div>
      <div inert>
        <MetricTabs active="cpu" onSelect={() => {}} readings={null} />
      </div>
      <div className="space-y-4">
        <TextLine type="text-sm" className="w-56" />
        <Skeleton className="h-[240px] w-full rounded-lg" />
        <div className="flex gap-5">
          {["w-20", "w-20", "w-16"].map((w, i) => (
            <div key={i} className="min-w-28 flex-1 space-y-1">
              <TextLine type="text-xs" className="w-14" />
              <TextLine type="text-lg" className={w} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
