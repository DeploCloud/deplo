"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { ExpandChevron } from "@/components/motion/expand-chevron";
import { Collapse } from "@/components/shared/collapse";

// Select, chevron, key, value, last modified, modified by, actions. Below md a row stacks.
export const ENV_LIST_COLS =
  "md:grid md:grid-cols-[1rem_1rem_minmax(0,1.1fr)_minmax(0,1.4fr)_7.5rem_9rem_5.5rem] md:items-center md:gap-3";

export function EnvList({
  select,
  children,
}: {
  select: React.ReactNode;
  children: React.ReactNode;
}) {
  const t = useTranslations("env.fields");
  return (
    <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
      <div
        className={cn(
          ENV_LIST_COLS,
          "h-10 px-3 text-xs font-medium text-muted-foreground max-md:hidden",
        )}
      >
        {select}
        <span />
        <span>{t("key")}</span>
        <span className="max-md:hidden">{t("value")}</span>
        <span>{t("lastModified")}</span>
        <span>{t("modifiedBy")}</span>
        <span className="text-right">{t("actions")}</span>
      </div>
      {children}
    </div>
  );
}

type EnvRowTone = "pending" | "draft";

export function EnvListRow({
  select,
  open,
  onToggle,
  keyCell,
  value,
  modified,
  author,
  actions,
  panel,
  tone,
}: {
  select?: React.ReactNode;
  open: boolean;
  onToggle: () => void;
  keyCell: React.ReactNode;
  value: React.ReactNode;
  modified?: React.ReactNode;
  author?: React.ReactNode;
  actions: React.ReactNode;
  panel: React.ReactNode;
  tone?: EnvRowTone;
}) {
  const t = useTranslations("env.list");
  return (
    <div
      className={cn(
        open && "bg-surface",
        tone === "pending" && "shadow-[inset_2px_0_0_var(--warning)]",
        tone === "draft" && "shadow-[inset_2px_0_0_var(--info)]",
      )}
    >
      <div className={cn(ENV_LIST_COLS, "flex items-start gap-2 px-3 py-2.5")}>
        <div className="flex h-5 items-center max-md:hidden">{select}</div>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-label={open ? t("hideDetails") : t("showDetails")}
          className="flex h-5 w-4 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <ExpandChevron open={open} className="size-4" />
        </button>
        <div className="min-w-0 flex-1 font-mono text-xs font-medium wrap-anywhere">
          {keyCell}
        </div>
        <div className="min-w-0 max-md:hidden">{value}</div>
        <div className="text-xs whitespace-nowrap text-muted-foreground max-md:hidden">
          {modified}
        </div>
        <div className="min-w-0 max-md:hidden">{author}</div>
        <div className="flex shrink-0 justify-end">{actions}</div>
      </div>
      <Collapse open={open} lazy className="px-3 pb-4 pl-9 md:pl-[4.25rem]">
        {panel}
      </Collapse>
    </div>
  );
}

// A note keeps its own line breaks; a row without one says so instead of opening onto nothing.
export function EnvNotePanel({
  note,
  action,
}: {
  note: string | null | undefined;
  action?: React.ReactNode;
}) {
  const t = useTranslations("env");
  return (
    <div className="max-w-2xl space-y-2">
      <p className="text-xs font-medium">{t("fields.note")}</p>
      {note ? (
        <p className="text-sm leading-relaxed whitespace-pre-line text-muted-foreground">
          {note}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">{t("list.noNote")}</p>
      )}
      {action}
    </div>
  );
}
