"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { motion, useReducedMotion } from "motion/react";
import useEmblaCarousel from "embla-carousel-react";
import Autoplay from "embla-carousel-autoplay";
import { ArrowButton } from "@/components/ui/arrow-button";
import { edgeFade } from "@/components/ui/scroll-fade";
import { cn } from "@/lib/utils";

// Paused while the pointer or the focus is on a slide, and again after a swipe.
const AUTOPLAY = {
  delay: 6000,
  stopOnInteraction: false,
  stopOnMouseEnter: true,
};

/**
 * A row of slides that snaps one at a time: swipe it or drag it with the mouse.
 * `viewport` is the ref for the frame, whose first child is the row; `autoplay` moves it on its own.
 */
export function useCarousel({ autoplay = false } = {}) {
  const still = useReducedMotion();
  const [viewport, api] = useEmblaCarousel(
    { align: "start" },
    autoplay && !still ? [Autoplay(AUTOPLAY)] : [],
  );
  const [at, setAt] = React.useState<{ active: number; snaps?: number }>({
    active: 0,
  });
  const [edges, setEdges] = React.useState({ left: 0, right: 0 });

  React.useEffect(() => {
    if (!api) return;
    const select = () =>
      setAt({
        active: api.selectedScrollSnap(),
        snaps: api.scrollSnapList().length,
      });
    // The row moves instead of scrolling, so how far it travelled stands in for the scroll.
    const scroll = () => {
      const { limit, location } = api.internalEngine();
      const next = edgeFade({
        scrollLeft: limit.max - location.get(),
        clientWidth: 0,
        scrollWidth: limit.length,
      });
      setEdges((prev) =>
        prev.left === next.left && prev.right === next.right ? prev : next,
      );
    };
    select();
    scroll();
    api
      .on("select", select)
      .on("reInit", select)
      .on("scroll", scroll)
      .on("reInit", scroll);
    return () => {
      api
        .off("select", select)
        .off("reInit", select)
        .off("scroll", scroll)
        .off("reInit", scroll);
    };
  }, [api]);

  const go = React.useCallback(
    (i: number) => {
      api?.scrollTo(i);
      // A step the reader took restarts the wait, so the next slide never follows at once.
      api?.plugins().autoplay?.reset();
    },
    [api],
  );

  return { viewport, edges, ...at, go };
}

/** Dots that say which slide is showing, and arrows that step to the next one. */
export function CarouselControls({
  labels,
  active,
  snaps,
  go,
}: {
  labels: string[];
} & Pick<ReturnType<typeof useCarousel>, "active" | "snaps" | "go">) {
  const t = useTranslations("templates");
  // Slides at the end that can never reach the start share the last stop.
  const stops = labels.slice(0, snaps);
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex h-10 items-center rounded-full bg-secondary px-2.5">
        {stops.map((label, i) => (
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
        <ArrowButton
          direction={-1}
          disabled={active === 0}
          onClick={() => go(active - 1)}
          aria-label={t("scrollLeft")}
        />
        <ArrowButton
          direction={1}
          disabled={active >= stops.length - 1}
          onClick={() => go(active + 1)}
          aria-label={t("scrollRight")}
        />
      </div>
    </div>
  );
}
