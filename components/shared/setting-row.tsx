import * as React from "react";

import { FieldLabel } from "@/components/ui/info-tip";
import type { DocsTopic } from "@/lib/docs";

export function SettingRow({
  label,
  info,
  docs,
  htmlFor,
  children,
}: {
  label: React.ReactNode;
  info?: React.ReactNode;
  docs?: DocsTopic;
  htmlFor?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border p-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <FieldLabel htmlFor={htmlFor} info={info} docs={docs}>
        {label}
      </FieldLabel>
      <div className="flex w-full min-w-0 justify-end sm:basis-72">
        {children}
      </div>
    </div>
  );
}
