import type { CSSProperties } from "react";

import { TemplateRail } from "@/components/templates/template-rail";
import { DOTS } from "@/components/templates/template-story";
import { Skeleton, TextLine } from "@/components/ui/skeleton";
import { DEFAULT_STOREFRONT } from "@/lib/templates/storefront-default";
import { cn } from "@/lib/utils";

// All, four categories and More, measured; p-1 -mt-1 is CategoryChips' unmeasured row.
const CHIP_WIDTHS = ["w-15", "w-29", "w-14", "w-30", "w-20", "w-19"];

export function StoreChipsSkeleton() {
  return (
    <div className="-mx-1 -mt-1 flex gap-2 overflow-hidden p-1">
      {CHIP_WIDTHS.map((width, i) => (
        <Skeleton
          key={i}
          className={cn("h-8 shrink-0 rounded-full", width)}
          shimmer
          shimmerDelay={i * 40}
        />
      ))}
    </div>
  );
}

export function StoreRailsSkeleton() {
  return (
    <div className="space-y-10">
      <div className="grid gap-3 lg:grid-cols-2">
        <StorySkeleton />
        <StorySkeleton />
      </div>

      {DEFAULT_STOREFRONT.collections.slice(0, 2).map((collection) => (
        <TemplateRail
          key={collection.title}
          title={collection.title}
          subtitle={collection.subtitle}
          shelf
        >
          {Array.from({ length: 9 }, (_, i) => (
            <LockupSkeleton key={i} divider={i % 3 !== 2} delay={i * 40} />
          ))}
        </TemplateRail>
      ))}
    </div>
  );
}

function StorySkeleton() {
  return (
    <div className="grid min-h-72 overflow-hidden rounded-2xl border border-border bg-card sm:grid-cols-[1fr_9rem]">
      <div className="flex flex-col justify-between gap-6 p-6">
        <div>
          <TextLine shimmer type="text-4xl leading-[1.1]" className="w-4/5" />
          <TextLine shimmer type="text-4xl leading-[1.1]" className="w-1/2" />
          <Description type="text-sm" />
        </div>
        <div className="flex items-center gap-3">
          <Skeleton className="size-10 rounded-[11px]" shimmer />
          <div className="min-w-0 flex-1">
            <TextLine shimmer type="text-sm" className="w-24" />
            <TextLine shimmer type="text-xs" className="w-16" />
          </div>
        </div>
      </div>
      <div
        className={cn(
          "hidden items-center justify-center border-l border-border bg-muted sm:flex",
          DOTS,
        )}
      >
        <Skeleton className="size-32 rounded-[32px]" shimmer />
      </div>
    </div>
  );
}

function LockupSkeleton({
  divider,
  delay,
}: {
  divider: boolean;
  delay: number;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3 px-2">
      <Skeleton
        className="size-14 rounded-[14px]"
        shimmer
        shimmerDelay={delay}
      />
      <div
        className={cn(
          "min-w-0 flex-1 self-stretch py-3",
          divider && "border-b border-border",
        )}
      >
        <TextLine
          shimmer
          shimmerDelay={delay}
          type="text-sm"
          className="w-24"
        />
        <TextLine
          shimmer
          shimmerDelay={delay}
          type="text-xs"
          className="w-4/5"
        />
      </div>
    </div>
  );
}

export function CardSkeleton({
  className,
  style,
}: {
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <div
      style={style}
      className={cn(
        "flex flex-col gap-3 rounded-xl border border-border bg-card p-4",
        className,
      )}
    >
      <Skeleton className="size-14 rounded-xl" shimmer />
      <div>
        <TextLine shimmer type="text-sm" className="w-24" />
        <Description type="text-xs" />
      </div>
    </div>
  );
}

// The cards clamp their description to two lines, and most fill both.
function Description({ type, last }: { type: string; last?: string }) {
  return (
    <div className={`mt-1 leading-relaxed ${type}`}>
      <TextLine shimmer className="w-full" />
      <TextLine shimmer type={last} className="w-2/3" />
    </div>
  );
}
