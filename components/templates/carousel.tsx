"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { motion } from "motion/react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useDragScroll } from "@/components/ui/drag-scroll";
import { useEdgeFade } from "@/components/ui/scroll-fade";
import { cn } from "@/lib/utils";

/** A row of equal slides that snaps one at a time: swipe it, scroll it or drag it with the mouse. */
export function useCarousel() {
  const { ref, edges, onScroll } = useEdgeFade();
  const [active, setActive] = React.useState(0);
  const settling = React.useRef<AbortController>(null);

  const go = React.useCallback(
    (i: number) => {
      const el = ref.current;
      const slide = el?.children[i] as HTMLElement | undefined;
      const first = el?.children[0] as HTMLElement | undefined;
      if (el && slide && first)
        el.scrollTo({
          left: slide.offsetLeft - first.offsetLeft,
          behavior: "smooth",
        });
    },
    [ref],
  );

  const track = () => {
    onScroll();
    const el = ref.current;
    const first = el?.children[0] as HTMLElement | undefined;
    if (!el || !first) return;
    const last = el.children.length - 1;
    // The last slides may never reach the start, so the end of the row is the last one.
    const end = el.scrollLeft >= el.scrollWidth - el.clientWidth - 1;
    const i = Math.round(el.scrollLeft / first.offsetWidth);
    setActive(end ? last : Math.min(last, i));
  };

  // Snapping would fight the mouse, so it pauses until the row has settled on a slide.
  const drag = useDragScroll(
    React.useMemo(
      () => ({
        start() {
          settling.current?.abort();
          if (ref.current) ref.current.style.scrollSnapType = "none";
        },
        end(dx: number) {
          const el = ref.current;
          const first = el?.children[0] as HTMLElement | undefined;
          if (!el || !first) return;
          const at = el.scrollLeft / first.offsetWidth;
          const i = dx < 0 ? Math.ceil(at - 0.15) : Math.floor(at + 0.15);
          go(Math.max(0, Math.min(el.children.length - 1, i)));
          const done = new AbortController();
          settling.current = done;
          const resume = () => {
            done.abort();
            el.style.scrollSnapType = "";
          };
          el.addEventListener("scrollend", resume, { signal: done.signal });
          const timer = setTimeout(resume, 800);
          done.signal.addEventListener("abort", () => clearTimeout(timer));
        },
      }),
      [ref, go],
    ),
  );

  return {
    active,
    go,
    edges,
    scroller: {
      ref,
      onScroll: track,
      onDragStart: (e: React.DragEvent) => e.preventDefault(),
      ...drag,
    },
  };
}

/** Dots that say which slide is showing, and arrows that step to the next one. */
export function CarouselControls({
  labels,
  active,
  go,
}: {
  labels: string[];
  active: number;
  go: (i: number) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex h-10 items-center rounded-full bg-secondary px-2.5">
        {labels.map((label, i) => (
          <button
            key={label}
            type="button"
            onClick={() => go(i)}
            aria-label={label}
            aria-current={i === active}
            className="flex h-full cursor-pointer items-center px-1"
          >
            <motion.span
              initial={false}
              animate={{ width: i === active ? 20 : 8 }}
              transition={{ type: "spring", stiffness: 500, damping: 40 }}
              className={cn(
                "block h-2 rounded-full",
                i === active ? "bg-foreground" : "bg-muted-foreground",
              )}
            />
          </button>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <CarouselArrow
          direction={-1}
          disabled={active === 0}
          onClick={() => go(active - 1)}
        />
        <CarouselArrow
          direction={1}
          disabled={active === labels.length - 1}
          onClick={() => go(active + 1)}
        />
      </div>
    </div>
  );
}

function CarouselArrow({
  direction,
  disabled,
  onClick,
}: {
  direction: -1 | 1;
  disabled: boolean;
  onClick: () => void;
}) {
  const t = useTranslations("templates");
  const Icon = direction === -1 ? ChevronLeft : ChevronRight;
  return (
    <Button
      variant="secondary"
      size="icon"
      onClick={onClick}
      disabled={disabled}
      aria-label={direction === -1 ? t("scrollLeft") : t("scrollRight")}
      className="size-10 rounded-full max-md:size-11"
    >
      <Icon />
    </Button>
  );
}
