"use client";

import * as React from "react";
import { useTranslations } from "next-intl";

import { ExpandChevron } from "@/components/motion/expand-chevron";
import { Collapse } from "@/components/shared/collapse";
import { titleClass } from "@/components/shared/page-header";

export function AdvancedSection({
  summary,
  children,
}: {
  summary?: React.ReactNode;
  children: React.ReactNode;
}) {
  const t = useTranslations("common");
  const [open, setOpen] = React.useState(false);
  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center justify-between gap-3 px-3 py-2.5 text-sm hover:bg-surface focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
      >
        <span className="shrink-0 font-medium">{t("advanced")}</span>
        <span className="flex min-w-0 items-center gap-2">
          {summary && !open && (
            <span className="truncate text-xs text-muted-foreground">
              {summary}
            </span>
          )}
          <ExpandChevron down open={open} className="size-4 shrink-0" />
        </span>
      </button>
      <Collapse open={open} className="space-y-5 border-t border-border p-4">
        {children}
      </Collapse>
    </div>
  );
}

export function AdvancedGroup({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-3">
      <p className={titleClass.group}>{title}</p>
      {children}
    </div>
  );
}
