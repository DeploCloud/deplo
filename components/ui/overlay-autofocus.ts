"use client";

const TABBABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

let autoFocusing = false;

export function isOverlayAutoFocusing(): boolean {
  return autoFocusing;
}

// Never the first thing focused: a hint icon would open its own tooltip, and the close X would show its ring.
const passedOver = (el: HTMLElement) =>
  el.hasAttribute("data-hint-trigger") || el.hasAttribute("data-overlay-close");

// Radix focuses the first tabbable on open and Chrome carries :focus-visible over.
export function overlayAutoFocus(event: Event, content: HTMLElement | null) {
  autoFocusing = true;
  setTimeout(() => {
    autoFocusing = false;
  }, 0);
  if (event.defaultPrevented) return;

  const tabbables = content
    ? [...content.querySelectorAll<HTMLElement>(TABBABLE)]
    : [];
  if (!tabbables[0] || !passedOver(tabbables[0])) return;
  event.preventDefault();
  (tabbables.find((el) => !passedOver(el)) ?? content)?.focus();
}
