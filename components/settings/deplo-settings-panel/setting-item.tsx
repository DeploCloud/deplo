import * as React from "react";

import { Card } from "@/components/ui/card";
import { FieldLabel } from "@/components/ui/info-tip";
import { ChangedDot } from "@/components/shared/save-bar/save-bar";
import type { DocsTopic } from "@/lib/docs";

export function SettingCard({
  title,
  action,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Card className="overflow-hidden">
      <div className="flex min-h-14 items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
        <h2 className="text-base font-semibold tracking-tight">{title}</h2>
        {action}
      </div>
      <div className="divide-y divide-border">{children}</div>
    </Card>
  );
}

export function SettingItem({
  icon: Icon,
  title,
  badge,
  description,
  info,
  docs,
  htmlFor,
  control,
  id,
  changed = false,
  children,
}: {
  id?: string;
  changed?: boolean;
  icon: React.ComponentType<{ className?: string }>;
  title: React.ReactNode;
  badge?: React.ReactNode;
  description?: React.ReactNode;
  info?: React.ReactNode;
  docs?: DocsTopic;
  htmlFor?: string;
  control?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div id={id} className="scroll-mt-20 space-y-3 p-4 sm:px-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Icon className="size-4 shrink-0 text-muted-foreground" />
            <FieldLabel htmlFor={htmlFor} info={info} docs={docs}>
              {title}
            </FieldLabel>
            {badge}
            <ChangedDot show={changed} />
          </div>
          {description && (
            <div className="max-w-md text-sm text-balance text-muted-foreground">
              {description}
            </div>
          )}
        </div>
        {control && (
          <div className="flex shrink-0 items-center gap-2">{control}</div>
        )}
      </div>
      {children}
    </div>
  );
}
