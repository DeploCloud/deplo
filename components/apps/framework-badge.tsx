import * as React from "react";
import { FrameworkIcon } from "@/components/shared/framework-icons";
import { Skeleton } from "@/components/ui/skeleton";
import { frameworkById } from "@/lib/apps/framework-catalog";
import { cn } from "@/lib/utils";

export function FrameworkBadge({
  id,
  className,
}: {
  id: string | null | undefined;
  className?: string;
}) {
  const framework = frameworkById(id);
  if (!framework) return null;
  return (
    <span className={cn("inline-flex items-center gap-1.5", className)}>
      <FrameworkIcon id={framework.id} className="size-3.5 shrink-0" />
      {framework.name}
    </span>
  );
}

export function FrameworkRow({
  id,
  caption,
}: {
  id: string | null | undefined;
  caption?: React.ReactNode;
}) {
  const framework = frameworkById(id);
  if (!framework) return null;
  return (
    <div className="flex items-center gap-3 rounded-xl border border-border p-3">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-strong">
        <FrameworkIcon id={framework.id} className="size-4" />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-medium">{framework.name}</span>
        {caption && (
          <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
            {caption}
          </span>
        )}
      </span>
    </div>
  );
}

export function FrameworkRowSkeleton() {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-border p-3">
      <Skeleton className="size-8 shrink-0 rounded-lg" />
      <span className="min-w-0 flex-1 space-y-1.5">
        <Skeleton className="h-3.5 w-24" />
        <Skeleton className="h-3 w-44" />
      </span>
    </div>
  );
}
