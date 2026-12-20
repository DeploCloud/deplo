"use client";

import * as React from "react";

// Past this many pixels a press is a drag, and the click it would end in is dropped.
const SLOP = 4;

interface Row {
  scrollLeft: number;
  setPointerCapture: (id: number) => void;
}
interface Press {
  pointerType: string;
  button: number;
  clientX: number;
  pointerId: number;
  currentTarget: Row;
}
/** Mouse-drag a sideways row. Touch already pans it natively, so only the mouse is handled. */
export function dragScroll() {
  let start: { x: number; left: number; id: number } | null = null;
  let dragged = false;
  const release = () => {
    start = null;
  };
  return {
    onPointerDown(e: Press) {
      dragged = false;
      start =
        e.pointerType === "mouse" && e.button === 0
          ? { x: e.clientX, left: e.currentTarget.scrollLeft, id: e.pointerId }
          : null;
    },
    onPointerMove(e: Pick<Press, "clientX" | "currentTarget">) {
      if (!start) return;
      const dx = e.clientX - start.x;
      if (!dragged && Math.abs(dx) < SLOP) return;
      if (!dragged) e.currentTarget.setPointerCapture(start.id);
      dragged = true;
      e.currentTarget.scrollLeft = start.left - dx;
    },
    onPointerUp: release,
    onPointerCancel() {
      release();
      dragged = false;
    },
    onClickCapture(e: { preventDefault(): void; stopPropagation(): void }) {
      if (!dragged) return;
      dragged = false;
      e.preventDefault();
      e.stopPropagation();
    },
  };
}

/** Spread on the scrolling element: `<div {...useDragScroll()}>`. */
export function useDragScroll() {
  return React.useMemo(() => dragScroll(), []);
}
