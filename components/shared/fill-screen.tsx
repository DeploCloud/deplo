"use client";

import * as React from "react";

import { cn } from "@/lib/utils";
import { fillHeight } from "./fill-height";

const never = () => () => {};

/** A box as tall as the screen that is left under it. Inside a dialog, or with more page below, it stays as it is. */
export function FillScreen({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  // Only a page the server drew is already on screen when this measures: that one grows, the rest open full.
  const drawn = React.useSyncExternalStore(
    never,
    () => false,
    () => true,
  );
  const grows = React.useRef(drawn);

  React.useLayoutEffect(() => {
    const el = ref.current;
    const main = el?.closest("main");
    const page = main?.firstElementChild;
    if (!el || !main || !page) return;
    const measure = () => {
      const box = el.getBoundingClientRect();
      const min = fillHeight({
        screen: window.innerHeight,
        top: box.top + window.scrollY,
        below: page.getBoundingClientRect().bottom - box.bottom,
        foot: parseFloat(getComputedStyle(main).paddingBottom),
      });
      el.style.minHeight = `${min}px`;
    };
    if (grows.current) el.style.transition = "min-height 250ms ease-out";
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(page);
    observer.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  return (
    <div ref={ref} className={cn("min-h-0", className)}>
      {children}
    </div>
  );
}
