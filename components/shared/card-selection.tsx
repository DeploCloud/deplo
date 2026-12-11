"use client";

import { FLOATING_BAR } from "@/components/shared/floating-bar";
import * as React from "react";
import { MousePointerSquareDashed, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { CardSelection } from "@/components/shared/use-card-selection";

export const MARQUEE_BOX =
  "pointer-events-none absolute z-10 hidden rounded-xl border-2 border-primary";

// Keys typed here belong to the field, dialog or open menu, not to the selection.
export const SELECTION_KEYS_OFF =
  "input, textarea, [contenteditable='true'], [role='dialog'], [role='menu']";

// A selected card grows its ring instead of snapping one on: the zero-spread
// base is what lets the box-shadow interpolate, and it paints nothing until
// something is picked.
export const SELECTABLE_CARD =
  "rounded-xl shadow-[0_0_0_0_var(--background),0_0_0_0_var(--primary)] transition-shadow duration-200";

export const SELECTED_RING =
  "shadow-[0_0_0_2px_var(--background),0_0_0_4px_var(--primary)]";

export function SelectionCanvas({
  canvasRef,
  marqueeRef,
  className,
  children,
}: Pick<CardSelection, "canvasRef" | "marqueeRef"> & {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      ref={canvasRef}
      className={cn("relative min-h-[60vh] select-none", className)}
    >
      <div ref={marqueeRef} className={MARQUEE_BOX} />
      {children}
    </div>
  );
}

type Modifiers = { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean };

export function selectableProps(
  id: string,
  onSelect: (e: Modifiers) => boolean,
): {
  "data-card-id": string;
  onClickCapture: (e: React.MouseEvent<HTMLElement>) => void;
} {
  return {
    "data-card-id": id,
    onClickCapture(e) {
      if (!e.currentTarget.contains(e.target as Node)) return;
      if (!(e.metaKey || e.ctrlKey || e.shiftKey)) return;
      if ((e.target as HTMLElement).closest?.("[data-card-actions]")) return;
      e.preventDefault();
      e.stopPropagation();
      onSelect(e);
    },
  };
}

export function SelectableCard({
  id,
  selected,
  onSelect,
  children,
}: {
  id: string;
  selected: boolean;
  onSelect: (e: Modifiers) => boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      {...selectableProps(id, onSelect)}
      className={cn(
        "touch-manipulation select-none",
        SELECTABLE_CARD,
        selected && SELECTED_RING,
      )}
    >
      {children}
    </div>
  );
}

export function SelectionBar({
  count,
  disabled = false,
  onSelectAll,
  onClear,
  children,
}: {
  count: number;
  disabled?: boolean;
  onSelectAll: () => void;
  onClear: () => void;
  children?: React.ReactNode;
}) {
  const t = useTranslations("shared.selection");
  if (count === 0) return null;
  return (
    <div
      data-selection-bar=""
      role="toolbar"
      aria-label={t("bulkActions")}
      aria-busy={disabled}
      className={FLOATING_BAR}
    >
      <div className="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-1 rounded-3xl border border-border bg-popover/95 py-1.5 pr-1.5 pl-4 shadow-lg backdrop-blur supports-[backdrop-filter]:bg-popover/80 sm:rounded-full">
        <span
          className="text-sm font-medium whitespace-nowrap"
          aria-live="polite"
        >
          {t("selected", { count })}
        </span>
        <span className="mx-1.5 h-5 w-px bg-border" />
        {children}
        <span className="mx-1.5 h-5 w-px bg-border" />
        <Button
          variant="ghost"
          size="sm"
          disabled={disabled}
          onClick={onSelectAll}
        >
          <MousePointerSquareDashed className="size-4" />
          {t("selectAll")}
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={disabled}
          aria-label={t("clear")}
          onClick={onClear}
        >
          <X className="size-4" />
        </Button>
      </div>
    </div>
  );
}

export function useSelectionShortcuts({
  count,
  selectAll,
  clear,
  onDelete,
}: {
  count: number;
  selectAll: () => void;
  clear: () => void;
  onDelete?: () => void;
}) {
  React.useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (t?.closest(SELECTION_KEYS_OFF)) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") {
        e.preventDefault();
        selectAll();
      } else if (e.key === "Escape" && count > 0) {
        clear();
      } else if (
        (e.key === "Delete" || e.key === "Backspace") &&
        onDelete &&
        count > 0
      ) {
        e.preventDefault();
        onDelete();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [count, selectAll, clear, onDelete]);
}
