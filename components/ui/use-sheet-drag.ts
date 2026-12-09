"use client";

import * as React from "react";
import { animate, useMotionValue, type MotionValue } from "motion/react";

import { PHONE } from "@/components/motion/use-phone";

const MOBILE = PHONE;
const HANDLE_PX = 30;
const CLOSE_PX = 80;
const SLOP_PX = 6;
const TEXT_FIELD = "input, textarea, select, [contenteditable='true']";
const KEYBOARD_PX = 150;
const ROOM_GAP_PX = 12;

/** How far the on-screen keyboard reaches up the layout viewport, or 0 when it is down. */
export function keyboardInset(
  innerHeight: number,
  vv: { height: number; offsetTop: number },
): number {
  const covered = innerHeight - vv.height - vv.offsetTop;
  return innerHeight - vv.height > KEYBOARD_PX ? Math.max(0, covered) : 0;
}

// Scrolls the field being typed in clear of the pinned title and buttons, inside its own scroller only:
// scrollIntoView would also move the locked page underneath.
function keepFieldInView(sheet: HTMLElement) {
  const field = document.activeElement as HTMLElement | null;
  if (!field || !sheet.contains(field) || !field.matches(TEXT_FIELD)) return;
  let box = field.parentElement;
  while (
    box &&
    box !== sheet &&
    !/(auto|scroll)/.test(getComputedStyle(box).overflowY)
  )
    box = box.parentElement;
  if (!box) return;
  const pinned = (slot: string) =>
    box.querySelector<HTMLElement>(`[data-slot="${slot}"]`)?.offsetHeight ?? 0;
  const f = field.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  const top = b.top + pinned("dialog-header") + 8;
  const bottom = b.bottom - pinned("dialog-footer") - 8;
  if (f.top < top) box.scrollTop -= top - f.top;
  else if (f.bottom > bottom) box.scrollTop += f.bottom - bottom;
}

/** A drag that ends here closes the sheet: far enough down, or flicked. */
export function dragCloses(dy: number, ms: number): boolean {
  return dy >= CLOSE_PX || (dy > 20 && dy / Math.max(1, ms) > 0.6);
}

/** A touch on the body drags the sheet only going down, mostly vertically, with nothing scrolled under it. */
export function bodyDragStarts(
  dx: number,
  dy: number,
  scrolled: boolean,
): boolean {
  return !scrolled && dy > 0 && dy >= Math.abs(dx);
}

function scrolledBelowTop(from: Element | null, sheet: HTMLElement): boolean {
  for (let n = from; n; n = n.parentElement) {
    if (n.scrollTop > 0) return true;
    if (n === sheet) return false;
  }
  return false;
}

function grabsAtOnce(el: HTMLElement, target: Element, y: number): boolean {
  if (y - el.getBoundingClientRect().top < HANDLE_PX) return true;
  return (
    !!target.closest("[data-sheet-drag]") &&
    !target.closest("button,a,input,textarea,select,[role=button]")
  );
}

// An action sheet's backdrop is a painted shadow, and the menu closes on pointerdown:
// the click that same tap fires next must not land on the page underneath.
export function swallowGhostClick() {
  if (!window.matchMedia(MOBILE).matches) return;
  const doc = document;
  const stop = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
  };
  doc.addEventListener("click", stop, { capture: true, once: true });
  window.setTimeout(
    () => doc.removeEventListener("click", stop, { capture: true }),
    600,
  );
}

// Radix blocks the page under a menu with pointer-events:none, which a card's pointer-events-auto
// actions punch through: a press there only closes the menu, it never opens a second one.
export function blockPressOutside(e: Event) {
  const target = e.target as Element | null;
  if (!target?.closest?.("[data-radix-popper-content-wrapper]"))
    e.preventDefault();
}

type Offset = MotionValue<number>;

function settle(offset: Offset) {
  void animate(offset, 0, { duration: 0.2, ease: "easeOut" });
}

function follow(offset: Offset, dy: number) {
  offset.set(dy > 0 ? dy : dy / 4);
}

// A bottom sheet closes when dragged down, as on iOS: from its pill or a [data-sheet-drag] header
// at once, from anywhere else once nothing under the finger is scrolled. It closes through Escape,
// so a sheet that refuses Escape (busy) refuses the drag and the backdrop too.
export function useSheetDrag() {
  const dirty = React.useRef(false);
  const sheet = React.useRef<HTMLElement | null>(null);
  const drag = React.useRef<{ y: number; t: number; id: number } | null>(null);
  const detach = React.useRef<(() => void) | null>(null);
  const [confirmDiscard, setConfirmDiscard] = React.useState(false);
  // The finger's offset, on translateY so it composes with the sheet's own rise (y).
  const offset = useMotionValue(0);

  const close = React.useCallback(() => {
    const el = sheet.current;
    if (!el) return;
    const dismiss = () => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
      window.setTimeout(() => {
        if (!el.isConnected || el.dataset.state !== "open") return;
        settle(offset);
      }, 60);
    };
    void animate(offset, el.offsetHeight, {
      duration: 0.18,
      ease: "easeIn",
    }).then(dismiss);
  }, [offset]);

  const release = React.useCallback(
    (dy: number, ms: number) => {
      if (!dragCloses(dy, ms)) return settle(offset);
      if (dirty.current) {
        settle(offset);
        setConfirmDiscard(true);
        return;
      }
      close();
    },
    [close, offset],
  );

  // Keep it stable: a new callback each render would re-attach and forget that the form changed.
  const ref = React.useCallback(
    (el: HTMLElement | null) => {
      detach.current?.();
      detach.current = null;
      sheet.current = el;
      if (!el) return;
      offset.jump(0);
      dirty.current = false;
      setConfirmDiscard(false);
      let touch: { x: number; y: number; t: number; dragging: boolean } | null =
        null;
      let noClickUntil = 0;
      const onStart = (e: TouchEvent) => {
        touch = null;
        const t = e.touches[0];
        const target = e.target as Element;
        if (e.touches.length !== 1 || !window.matchMedia(MOBILE).matches)
          return;
        if (grabsAtOnce(el, target, t.clientY) || target.closest(TEXT_FIELD))
          return;
        touch = { x: t.clientX, y: t.clientY, t: e.timeStamp, dragging: false };
      };
      const onMove = (e: TouchEvent) => {
        if (!touch) return;
        const t = e.touches[0];
        const dx = t.clientX - touch.x;
        const dy = t.clientY - touch.y;
        if (!touch.dragging) {
          if (Math.abs(dx) < SLOP_PX && Math.abs(dy) < SLOP_PX) return;
          const scrolled = scrolledBelowTop(e.target as Element, el);
          if (!e.cancelable || !bodyDragStarts(dx, dy, scrolled)) {
            touch = null;
            return;
          }
          touch.dragging = true;
          offset.stop();
        }
        e.preventDefault();
        follow(offset, dy);
      };
      const onEnd = (e: TouchEvent) => {
        const d = touch;
        touch = null;
        if (!d?.dragging) return;
        // A menu item selects on pointerup, so the finger lifting off a drag must not choose one.
        noClickUntil = e.timeStamp + 400;
        release(e.changedTouches[0].clientY - d.y, e.timeStamp - d.t);
      };
      const onCancel = () => {
        const d = touch;
        touch = null;
        if (d?.dragging) settle(offset);
      };
      const onClick = (e: MouseEvent) => {
        if (e.timeStamp > noClickUntil) return;
        e.preventDefault();
        e.stopPropagation();
      };
      el.addEventListener("touchstart", onStart, { passive: true });
      el.addEventListener("touchmove", onMove, { passive: false });
      el.addEventListener("touchend", onEnd);
      el.addEventListener("touchcancel", onCancel);
      el.addEventListener("click", onClick, true);
      // The sheet rides on the keyboard: the layout viewport keeps its height, the visual one shrinks.
      const vv = window.visualViewport;
      const fit = () => {
        const kb =
          vv && window.matchMedia(MOBILE).matches
            ? keyboardInset(window.innerHeight, vv)
            : 0;
        if (!kb || !vv) {
          delete el.dataset.keyboard;
          el.style.removeProperty("--kb");
          el.style.removeProperty("--sheet-room");
          return;
        }
        el.dataset.keyboard = "";
        el.style.setProperty("--kb", `${kb}px`);
        el.style.setProperty("--sheet-room", `${vv.height - ROOM_GAP_PX}px`);
        requestAnimationFrame(() => keepFieldInView(el));
      };
      const onFocus = () => requestAnimationFrame(() => keepFieldInView(el));
      vv?.addEventListener("resize", fit);
      vv?.addEventListener("scroll", fit);
      el.addEventListener("focusin", onFocus);
      fit();
      detach.current = () => {
        vv?.removeEventListener("resize", fit);
        vv?.removeEventListener("scroll", fit);
        el.removeEventListener("focusin", onFocus);
        el.removeEventListener("touchstart", onStart);
        el.removeEventListener("touchmove", onMove);
        el.removeEventListener("touchend", onEnd);
        el.removeEventListener("touchcancel", onCancel);
        el.removeEventListener("click", onClick, true);
      };
    },
    [release, offset],
  );

  const handlers = {
    // Only a form can lose something: a search box or a live filter closes without asking.
    onInput: (e: React.FormEvent<HTMLElement>) => {
      if ((e.target as Element).closest("form")) dirty.current = true;
    },
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (!window.matchMedia(MOBILE).matches) return;
      const el = e.currentTarget;
      if (!grabsAtOnce(el, e.target as Element, e.clientY)) return;
      sheet.current = el;
      drag.current = { y: e.clientY, t: e.timeStamp, id: e.pointerId };
      el.setPointerCapture(e.pointerId);
      offset.stop();
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (!d || e.pointerId !== d.id) return;
      follow(offset, e.clientY - d.y);
    },
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (!d || e.pointerId !== d.id) return;
      drag.current = null;
      release(e.clientY - d.y, e.timeStamp - d.t);
    },
    onPointerCancel: () => {
      if (!drag.current) return;
      drag.current = null;
      settle(offset);
    },
  };

  // A tap on the backdrop closes like a drag does: a form with changes asks first.
  const guardOutside = (event: Event) => {
    if (!dirty.current || !window.matchMedia(MOBILE).matches) return;
    event.preventDefault();
    setConfirmDiscard(true);
  };

  const discard = () => {
    setConfirmDiscard(false);
    dirty.current = false;
    close();
  };

  return {
    ref,
    offset,
    handlers,
    guardOutside,
    confirmDiscard,
    keepEditing: () => setConfirmDiscard(false),
    discard,
  };
}
