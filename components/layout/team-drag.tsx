"use client";

import * as React from "react";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

export interface DragHandle {
  ref: (el: HTMLElement | null) => void;
  style: React.CSSProperties;
  dragging: boolean;
  /** Goes on the element that is grabbed. */
  grip: React.HTMLAttributes<HTMLElement>;
}

type Row = (id: string, handle: DragHandle) => React.ReactNode;

/** The team menu's rows, reordered by dragging: its own file, since the menu is on every page. */
export function TeamDrag({
  ids,
  onReorder,
  row,
}: {
  ids: string[];
  onReorder: (ids: string[]) => void;
  row: Row;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
  );

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from >= 0 && to >= 0) onReorder(arrayMove(ids, from, to));
  }

  return (
    <DndContext
      id="dnd-team-switcher"
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={onDragEnd}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        {ids.map((id) => (
          <SortableRow key={id} id={id} row={row} />
        ))}
      </SortableContext>
    </DndContext>
  );
}

function SortableRow({ id, row }: { id: string; row: Row }) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });
  return row(id, {
    ref: setNodeRef,
    style: { transform: CSS.Transform.toString(transform), transition },
    dragging: isDragging,
    grip: { ...attributes, ...listeners },
  });
}
