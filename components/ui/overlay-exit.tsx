"use client";

import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";

const OverlayOpen = React.createContext(true);

// Radix's Root, plus the open state its content needs to hold still while it animates out.
export function OverlayRoot({
  open: openProp,
  defaultOpen,
  onOpenChange,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  const [uncontrolled, setUncontrolled] = React.useState(defaultOpen ?? false);
  const open = openProp ?? uncontrolled;
  return (
    <OverlayOpen.Provider value={open}>
      <DialogPrimitive.Root
        {...props}
        open={open}
        onOpenChange={(next) => {
          if (openProp === undefined) setUncontrolled(next);
          onOpenChange?.(next);
        }}
      />
    </OverlayOpen.Provider>
  );
}

// Every modal closes animated: the last open children stay through the exit, and a modal its
// parent unmounts outright (`{x && <Dialog open />}`) leaves a copy behind that plays the exit.
export function useOverlayExit(
  children: React.ReactNode,
  content: React.RefObject<HTMLElement | null>,
  overlay: React.RefObject<HTMLElement | null>,
) {
  const open = React.useContext(OverlayOpen);
  React.useLayoutEffect(
    () => () => {
      ghostExit(overlay.current);
      ghostExit(content.current);
    },
    [content, overlay],
  );
  /* eslint-disable react-hooks/refs -- the last open render is held on purpose */
  const shown = React.useRef(children);
  if (open) shown.current = children;
  const held = shown.current;
  /* eslint-enable react-hooks/refs */
  return held;
}

export function ghostExit(node: HTMLElement | null) {
  if (!node?.isConnected) return;
  const elapsed =
    node.dataset.state === "closed"
      ? node.getAnimations()[0]?.currentTime
      : null;
  const ghost = node.cloneNode(true) as HTMLElement;
  const live = [node, ...node.querySelectorAll<HTMLElement>("*")];
  const copies = [ghost, ...ghost.querySelectorAll<HTMLElement>("*")];
  const scrolls: (() => void)[] = [];
  live.forEach((el, i) => {
    const copy = copies[i];
    copy.removeAttribute("id");
    const { scrollTop, scrollLeft } = el;
    if (scrollTop || scrollLeft)
      scrolls.push(() => copy.scrollTo(scrollLeft, scrollTop));
    const field = el as HTMLInputElement;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && field.type !== "file")
      (copy as HTMLInputElement).value = field.value;
  });
  queueMicrotask(() => {
    // Still in the page: React's StrictMode rehearsing an unmount, not a real one.
    if (node.isConnected) return;
    ghost.dataset.state = "closed";
    ghost.inert = true;
    ghost.style.pointerEvents = "none";
    document.body.append(ghost);
    scrolls.forEach((restore) => restore());
    const animations = ghost.getAnimations();
    if (elapsed != null) for (const a of animations) a.currentTime = elapsed;
    void Promise.allSettled(animations.map((a) => a.finished)).then(() =>
      ghost.remove(),
    );
  });
}
