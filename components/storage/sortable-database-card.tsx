"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { motion } from "motion/react";
import { GripVertical } from "lucide-react";
import { scopeListenersToSubtree } from "@/lib/ui/portal-event-scope";
import {
  SELECTABLE_CARD,
  SELECTED_RING,
} from "@/components/shared/card-selection";
import { cn } from "@/lib/utils";

export function SortableCard({
  id,
  selected,
  groupDragging = false,
  locked = false,
  onSelect,
  children,
}: {
  id: string;
  selected: boolean;
  groupDragging?: boolean;
  locked?: boolean;
  onSelect: (e: {
    metaKey: boolean;
    ctrlKey: boolean;
    shiftKey: boolean;
  }) => boolean;
  children: (opts: {
    handle: React.ReactNode;
    dragActive: boolean;
  }) => React.ReactNode;
}) {
  const t = useTranslations("databases.grid");
  const {
    setNodeRef,
    setActivatorNodeRef,
    attributes,
    listeners,
    transform,
    transition,
    isDragging,
  } = useSortable({ id, disabled: locked });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const { onKeyDown: keyboardListener, ...rawPointerListeners } =
    listeners ?? {};
  const pointerListeners = scopeListenersToSubtree(rawPointerListeners);
  const {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    role: _role,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    "aria-roledescription": _rd,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    "aria-pressed": _ap,
    ...wrapperAttributes
  } = attributes;

  const draggedRef = React.useRef(false);
  React.useEffect(() => {
    if (isDragging) {
      draggedRef.current = true;
      return;
    }
    const t = window.setTimeout(() => {
      draggedRef.current = false;
    }, 300);
    return () => window.clearTimeout(t);
  }, [isDragging]);

  function onClickCapture(e: React.MouseEvent<HTMLDivElement>) {
    if (!e.currentTarget.contains(e.target as Node)) return;
    const onControls = Boolean(
      (e.target as HTMLElement).closest?.("[data-card-actions]"),
    );
    if (draggedRef.current) {
      draggedRef.current = false;
      if (onControls) return;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if ((e.metaKey || e.ctrlKey || e.shiftKey) && !locked && !onControls) {
      e.preventDefault();
      e.stopPropagation();
      onSelect(e);
    }
  }

  const handle = (
    <button
      ref={setActivatorNodeRef}
      type="button"
      aria-label={t("dragToReorder")}
      className="cursor-grab rounded-md p-1 text-muted-foreground/60 opacity-0 transition-opacity group-hover:opacity-100 hover:bg-accent hover:text-foreground focus-visible:opacity-100 active:cursor-grabbing"
      onClick={(e) => e.preventDefault()}
      onKeyDown={keyboardListener as React.KeyboardEventHandler}
      {...attributes}
    >
      <GripVertical className="size-4" />
    </button>
  );

  return (
    <div
      ref={setNodeRef}
      style={style}
      data-card-id={id}
      onClickCapture={onClickCapture}
      className={cn(
        "touch-manipulation select-none [-webkit-touch-callout:none]",
        SELECTABLE_CARD,
        selected && SELECTED_RING,
        isDragging && "relative z-10",
      )}
      {...wrapperAttributes}
      {...pointerListeners}
    >
      {/* Inside, so the inline opacity dnd-kit puts on a dropped card still hides it. */}
      <motion.div
        initial={false}
        animate={{ opacity: isDragging || groupDragging ? 0.4 : 1 }}
        transition={{ duration: isDragging || groupDragging ? 0.15 : 0 }}
      >
        {children({ handle, dragActive: isDragging })}
      </motion.div>
    </div>
  );
}
