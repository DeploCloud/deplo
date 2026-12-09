import { useTranslations } from "next-intl";

import { Skeleton } from "@/components/ui/skeleton";

const LINES: [string, string][] = [
  ["w-11", "w-3/4"],
  ["w-12", "w-1/2"],
  ["w-14", "w-5/6"],
  ["w-11", "w-2/5"],
  ["w-12", "w-4/5"],
  ["w-11", "w-3/5"],
  ["w-14", "w-11/12"],
  ["w-12", "w-1/2"],
  ["w-11", "w-2/3"],
  ["w-12", "w-7/12"],
  ["w-14", "w-3/4"],
  ["w-11", "w-1/3"],
  ["w-12", "w-5/6"],
  ["w-11", "w-2/5"],
  ["w-14", "w-4/5"],
  ["w-12", "w-1/2"],
  ["w-11", "w-3/5"],
  ["w-12", "w-11/12"],
];

// More rows than the pane is tall; the pane clips them, so it always looks full.
const ROWS = Array.from({ length: 64 }, (_, i) => LINES[i % LINES.length]);

export function LogPaneSkeleton() {
  const t = useTranslations("monitoring.logs");
  return (
    <div
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
      role="status"
      aria-busy
      aria-label={t("loading")}
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-surface px-3 py-2">
        <Skeleton className="size-4" />
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-9 w-36 rounded-lg" />
        <Skeleton className="h-4 w-20 rounded-full" />
        <Skeleton className="h-9 w-full max-w-100 rounded-lg" />
        <Skeleton className="h-9 w-36 rounded-lg" />
        <div className="ml-auto flex items-center gap-1">
          <Skeleton className="size-9 rounded-lg" />
          <Skeleton className="size-9 rounded-lg" />
          <Skeleton className="size-9 rounded-lg" />
          <Skeleton className="size-9 rounded-lg" />
          <Skeleton className="size-9 rounded-lg" />
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-2 overflow-hidden bg-black/90 p-3">
        {ROWS.map(([pill, msg], i) => (
          <div key={i} className="flex items-center gap-3">
            <Skeleton shimmer className={`h-4 shrink-0 rounded ${pill}`} />
            <Skeleton shimmer className={`h-4 ${msg}`} />
          </div>
        ))}
      </div>
    </div>
  );
}
