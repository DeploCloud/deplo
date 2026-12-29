"use client";

import { Lock, TriangleAlert } from "lucide-react";

import { BrandMark } from "@/components/brand/brand-logo";
import { cn } from "@/lib/utils";

const MENU = ["w-11", "w-14", "w-9", "w-13", "w-11"];

function Bar({ className }: { className: string }) {
  return (
    <span className={cn("block h-1.5 rounded-full bg-border", className)} />
  );
}

/** The panel in a browser, at the address it answers on. */
export function PanelPreview({
  host,
  secure,
}: {
  host: string;
  /** Null while nothing is known about the certificate. */
  secure: boolean | null;
}) {
  const Mark = secure === false ? TriangleAlert : Lock;
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-background">
      <div className="flex h-11 items-center gap-3 border-b border-border px-3">
        <span className="flex shrink-0 gap-1.5" aria-hidden>
          {[0, 1, 2].map((i) => (
            <span key={i} className="size-2 rounded-full bg-border" />
          ))}
        </span>
        <span className="flex h-7 min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-field px-3 text-sm font-medium">
          <Mark
            aria-hidden
            className={cn(
              "size-3.5 shrink-0",
              secure === null
                ? "text-muted-foreground"
                : secure
                  ? "text-success"
                  : "text-warning",
            )}
          />
          <span className="truncate" title={host}>
            {host}
          </span>
        </span>
        <span className="w-9 shrink-0 max-sm:hidden" />
      </div>
      <div className="flex h-44 opacity-35" aria-hidden>
        <div className="w-24 shrink-0 space-y-3.5 border-e border-border p-3.5">
          <BrandMark size={16} />
          {MENU.map((w, i) => (
            <Bar key={i} className={w} />
          ))}
        </div>
        <div className="grid flex-1 grid-cols-2 gap-2.5 p-3.5">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="rounded-md border border-border p-2.5">
              <div className="flex items-center justify-between">
                <span className="size-4 rounded bg-border" />
                <span className="size-1.5 rounded-full bg-border" />
              </div>
              <div className="mt-3 space-y-2">
                <Bar className="w-3/5" />
                <Bar className="w-2/5" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
