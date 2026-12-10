"use client";

import * as React from "react";

import { DeploMark } from "@/components/logo";
import { cn } from "@/lib/utils";

const BAR = 40;
// On a phone the window is cut short, so the list under it stays in reach.
const PHONE_CROP = 0.55;

type Size = { w: number; h: number };

/** A browser window around the preview: the page is laid out at this screen's size, then scaled to fit. */
export function PreviewWindow({
  tabTitle,
  icon,
  theme,
  wide,
  children,
}: {
  tabTitle: string;
  icon: string | null;
  theme: "light" | "dark";
  wide: boolean;
  children: React.ReactNode;
}) {
  const area = React.useRef<HTMLDivElement>(null);
  const [box, setBox] = React.useState<Size | null>(null);
  const [screen, setScreen] = React.useState<Size | null>(null);

  React.useEffect(() => {
    const el = area.current;
    if (!el) return;
    const read = () => {
      setBox({ w: el.clientWidth, h: el.clientHeight });
      setScreen({ w: window.innerWidth, h: window.innerHeight });
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    window.addEventListener("resize", read);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", read);
    };
  }, []);

  const scale =
    box && screen
      ? wide
        ? Math.min((box.w - 2) / screen.w, (box.h - BAR - 2) / screen.h)
        : (box.w - 2) / screen.w
      : 0;
  return (
    <div ref={area} className={wide ? "absolute inset-0" : "w-full"}>
      {screen && scale > 0 && (
        <div
          className={cn(
            theme === "dark" ? "dark" : "force-light",
            "mx-auto overflow-hidden rounded-xl border border-border bg-background text-foreground shadow-lg",
          )}
          style={{ width: screen.w * scale + 2 }}
        >
          <div className="flex h-10 items-end border-b border-border bg-surface px-2">
            <div
              data-brand-spot="tab"
              data-brand-whole=""
              className="-mb-px flex h-8 max-w-64 min-w-0 items-center gap-2 rounded-t-lg border border-b-0 border-border bg-background px-3 text-xs"
            >
              {/* With no icon of its own the browser shows Deplo's favicon. */}
              {icon ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={icon}
                  alt=""
                  className="size-4 shrink-0 rounded-[22%] object-contain"
                />
              ) : (
                <DeploMark size={16} />
              )}
              <span className="truncate">{tabTitle}</span>
            </div>
          </div>
          <div
            className="relative overflow-hidden"
            style={{
              height: screen.h * scale * (wide ? 1 : PHONE_CROP),
            }}
          >
            <div
              inert
              className="absolute"
              style={{
                top: 0,
                left: 0,
                width: screen.w,
                height: screen.h,
                transform: `scale(${scale})`,
                transformOrigin: "0 0",
              }}
            >
              {children}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
