"use client";

import * as React from "react";
import { titleClass } from "@/components/shared/page-header";
import { cn } from "@/lib/utils";

export function FieldGroup({
  icon: Icon,
  title,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <fieldset className="space-y-3">
      <legend className={cn("flex items-center gap-2", titleClass.group)}>
        <Icon className="size-3.5" />
        {title}
      </legend>
      <div className="space-y-4">{children}</div>
    </fieldset>
  );
}
