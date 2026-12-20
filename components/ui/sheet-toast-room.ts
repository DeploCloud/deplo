"use client";

import * as React from "react";

// Toasts rise above every open bottom sheet instead of covering its buttons (`--sheet-room`, globals.css).
const sheets = new Map<HTMLElement, number>();

function apply() {
  const room = Math.max(0, ...sheets.values());
  const style = document.documentElement.style;
  if (room) style.setProperty("--sheet-room", `${room}px`);
  else style.removeProperty("--sheet-room");
}

export function useSheetToastRoom(
  ref: React.RefObject<HTMLElement | null>,
  active: boolean,
) {
  React.useEffect(() => {
    const node = ref.current;
    if (!active || !node) return;
    const observer = new ResizeObserver(() => {
      sheets.set(node, node.offsetHeight);
      apply();
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
      sheets.delete(node);
      apply();
    };
  }, [ref, active]);
}
