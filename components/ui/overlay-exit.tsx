"use client";

import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  animate,
  type DOMKeyframesDefinition,
  type MotionProps,
  type TargetAndTransition,
} from "motion/react";

import { presenceRoot } from "@/components/motion/presence-root";
import { LEAVE } from "@/components/motion/presets";

// Radix's Root, plus the open state its content needs to stay mounted while it animates out.
export const { Root: OverlayRoot, useOpen: useOverlayOpen } = presenceRoot(
  DialogPrimitive.Root,
);

/** Plays a detached copy's exit and resolves when it is over. */
type GhostPlay = (ghost: HTMLElement) => Promise<unknown>;

/** The same exit the live element would have played. */
export function playExit({ exit, transition }: MotionProps): GhostPlay {
  const { transition: own, ...to } = exit as TargetAndTransition;
  return (ghost) =>
    (matchMedia("(prefers-reduced-motion: reduce)").matches
      ? animate(ghost, { opacity: 0 }, LEAVE)
      : animate(ghost, to as DOMKeyframesDefinition, own ?? transition)
    ).then(() => undefined);
}

// Every modal closes animated: the last open children stay through the exit, and a modal its
// parent unmounts outright (`{x && <Dialog open />}`) leaves a copy behind that plays the exit.
export function useOverlayExit(
  children: React.ReactNode,
  parts: [React.RefObject<HTMLElement | null>, GhostPlay][],
) {
  const open = useOverlayOpen();
  const latest = React.useRef(parts);
  React.useLayoutEffect(() => {
    latest.current = parts;
  });
  React.useLayoutEffect(
    () => () => {
      for (const [ref, play] of latest.current) ghostExit(ref.current, play);
    },
    [],
  );
  /* eslint-disable react-hooks/refs -- the last open render is held on purpose */
  const shown = React.useRef(children);
  if (open) shown.current = children;
  const held = shown.current;
  /* eslint-enable react-hooks/refs */
  return held;
}

// The copy starts from the node's inline styles, so one unmounted mid-exit carries on from there.
export function ghostExit(node: HTMLElement | null, play: GhostPlay) {
  if (!node?.isConnected) return;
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
    const remove = () => ghost.remove();
    void Promise.resolve(play(ghost)).then(remove, remove);
  });
}
