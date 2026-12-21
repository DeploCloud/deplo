"use client";

import * as React from "react";

// Every open modal, bottom first. Only the top one shows; the ones under it stay mounted, hidden,
// and come back as it closes.
let stack: readonly string[] = [];
const listeners = new Set<() => void>();

function update(next: readonly string[]) {
  stack = next;
  listeners.forEach((l) => l());
}

export function openOverlay(id: string): () => void {
  update([...stack, id]);
  return () => update(stack.filter((x) => x !== id));
}

export const isCovered = (id: string) =>
  stack.includes(id) && stack.at(-1) !== id;

export const isNested = (id: string) => stack.indexOf(id) > 0;

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}
const never = () => false;

/** covered: another modal is over this one. nested: this one is over another. */
export function useOverlayStack(open: boolean) {
  const id = React.useId();
  const openedFrom = React.useRef<HTMLElement | null>(null);
  React.useLayoutEffect(() => {
    if (!open) return;
    const close = openOverlay(id);
    openedFrom.current = isNested(id)
      ? (document.activeElement as HTMLElement | null)
      : null;
    return close;
  }, [open, id]);
  // Radix only knows a trigger: without one, closing would drop the focus out of the modal underneath.
  const returnFocus = React.useCallback((event: Event) => {
    if (event.defaultPrevented || !openedFrom.current?.isConnected) return;
    event.preventDefault();
    openedFrom.current.focus();
  }, []);
  return {
    returnFocus,
    covered: React.useSyncExternalStore(subscribe, () => isCovered(id), never),
    nested: React.useSyncExternalStore(subscribe, () => isNested(id), never),
  };
}
