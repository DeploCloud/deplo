import type * as React from "react";
import type { LucideIcon } from "lucide-react";

import { Bone } from "@/components/ui/skeleton";

/** One way of signing in: what it is, how it stands, and what can be done about it. */
export function SecurityRow({
  icon: Icon,
  title,
  tip,
  status,
  description,
  actions,
  loading = false,
  children,
}: {
  icon: LucideIcon;
  title: string;
  tip: React.ReactNode;
  status?: string | null;
  description: React.ReactNode;
  actions?: React.ReactNode;
  loading?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <section className="py-5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <Icon className="size-5 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1 basis-56">
          <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold">
            {title}
            {tip}
            {status && (
              <span className="text-xs font-medium text-success">{status}</span>
            )}
          </h3>
          <p className="mt-1 max-w-md text-sm text-balance text-muted-foreground">
            <Bone loading={loading}>{description}</Bone>
          </p>
        </div>
        {actions && (
          <div className="flex flex-wrap items-center gap-2 max-sm:ps-9">
            {actions}
          </div>
        )}
      </div>
      {children}
    </section>
  );
}
