"use client";

import * as React from "react";
import { GripVertical } from "lucide-react";
import { useTranslations } from "next-intl";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { motion, useReducedMotionConfig } from "motion/react";
import { EXPAND } from "@/components/motion/presets";
import { scopeListenersToSubtree } from "@/lib/ui/portal-event-scope";
import {
  SELECTABLE_CARD,
  SELECTED_RING,
} from "@/components/shared/card-selection";
import { cn } from "@/lib/utils";

export function SortableItem({
  id,
  dragging,
  scaleOut = false,
  selected = false,
  groupDragging = false,
  locked = false,
  dropOnly = false,
  dataKind,
  onSelect,
  children,
}: {
  id: string;
  dragging: boolean;
  scaleOut?: boolean;
  selected?: boolean;
  groupDragging?: boolean;
  locked?: boolean;
  // Takes a drop and never moves itself: a card that only holds other cards.
  dropOnly?: boolean;
  dataKind?: string;
  onSelect?: (e: React.MouseEvent) => void;
  children: (opts: {
    handle: React.ReactNode;
    dragActive: boolean;
    isOver: boolean;
  }) => React.ReactNode;
}) {
  const t = useTranslations("overview.selection");
  const {
    setNodeRef,
    setActivatorNodeRef,
    attributes,
    listeners,
    transform,
    transition,
    isDragging,
    isOver,
    index,
  } = useSortable({
    id,
    disabled: dropOnly ? { draggable: true, droppable: false } : locked,
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const { onKeyDown: keyboardListener, ...rawPointerDragListeners } =
    listeners ?? {};
  const pointerDragListeners = scopeListenersToSubtree(rawPointerDragListeners);
  const {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- omitted via rest
    role: _omitRole,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- omitted via rest
    "aria-roledescription": _omitRoleDesc,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- omitted via rest
    "aria-pressed": _omitPressed,
    ...wrapperAttributes
  } = attributes;

  const still = useReducedMotionConfig();
  const jiggling = dragging && !isDragging && !still;
  const faded = isDragging || groupDragging;
  // Neighbours wiggle out of phase.
  const jiggle = {
    duration: 0.22,
    ease: "easeInOut",
    repeat: Infinity,
    delay: -((index ?? 0) % 6) * 0.04,
  } as const;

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
    // Portals move the DOM node, not the React parent, so a portalled menu clicks through here.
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
    if (
      (e.metaKey || e.ctrlKey || e.shiftKey) &&
      onSelect &&
      !locked &&
      !onControls
    ) {
      e.preventDefault();
      e.stopPropagation();
      onSelect(e);
    }
  }

  const handle = (
    <button
      ref={setActivatorNodeRef}
      type="button"
      aria-label={t("drag")}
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
      data-card-kind={dataKind}
      onClickCapture={onClickCapture}
      className={cn(
        "touch-manipulation select-none [-webkit-touch-callout:none]",
        SELECTABLE_CARD,
        "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none",
        selected && SELECTED_RING,
        isDragging && "relative z-10",
      )}
      {...wrapperAttributes}
      {...pointerDragListeners}
    >
      <motion.div
        className="rounded-xl"
        initial={false}
        animate={{
          rotate: jiggling ? [-0.55, 0.55, -0.55] : 0,
          y: jiggling ? [-0.25, 0.25, -0.25] : 0,
          opacity: faded ? 0.4 : 1,
          scale: isDragging && scaleOut ? 0 : 1,
        }}
        transition={{
          ...EXPAND,
          rotate: jiggling ? jiggle : EXPAND,
          y: jiggling ? jiggle : EXPAND,
          opacity: { duration: faded && !isDragging ? 0.15 : 0 },
        }}
      >
        {children({ handle, dragActive: dragging, isOver })}
      </motion.div>
    </div>
  );
}
