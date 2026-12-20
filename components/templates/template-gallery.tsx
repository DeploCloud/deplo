"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { ScrollFade, fadeMask } from "@/components/ui/scroll-fade";
import { CarouselControls, useCarousel } from "@/components/templates/carousel";
import { cn } from "@/lib/utils";

// The space after each screenshot, as padding so the row snaps the same at both ends.
const GAP = 12;

/** A template's screenshots in a row that runs to the page's edges; one opens full size. */
export function TemplateGallery({
  images,
  name,
}: {
  images: string[];
  name: string;
}) {
  const t = useTranslations("templates.gallery");
  const [open, setOpen] = React.useState<number | null>(null);
  const { viewport, edges, ...carousel } = useCarousel();
  const column = React.useRef<HTMLElement>(null);
  const bleed = useBleed(column);
  const alt = (i: number) => t("alt", { name, n: i + 1 });
  // The focus moves with the shown screenshot, so the arrow keys never leave a ring behind.
  const show = (i: number, dialog: HTMLElement) => {
    setOpen(i);
    dialog.querySelectorAll<HTMLElement>("[data-thumb]")[i]?.focus();
  };

  return (
    <section ref={column} aria-label={t("title")} className="space-y-4">
      <div
        ref={viewport}
        style={{
          ...fadeMask(Math.min(edges.left, bleed.left), edges.right),
          marginLeft: -bleed.left,
          paddingLeft: bleed.left,
          marginRight: -bleed.right,
          paddingRight: Math.max(0, bleed.right - GAP),
        }}
        className="overflow-hidden py-1"
      >
        <div className="flex touch-pan-y touch-pinch-zoom">
          {images.map((src, i) => (
            <div
              key={src}
              className="shrink-0"
              style={{ paddingInlineEnd: GAP }}
            >
              <button
                type="button"
                onClick={() => setOpen(i)}
                className="block w-[80vw] cursor-zoom-in overflow-hidden rounded-3xl border border-border sm:w-lg lg:w-2xl"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={src}
                  alt={alt(i)}
                  loading="lazy"
                  draggable={false}
                  className="aspect-16/10 w-full object-cover select-none"
                />
              </button>
            </div>
          ))}
        </div>
      </div>
      {images.length > 1 && (
        <CarouselControls labels={images.map((_, i) => alt(i))} {...carousel} />
      )}

      <Dialog open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent
          hideClose
          className="md:w-[min(92vw,(85dvh_-_8rem)*1.6)] md:max-w-none md:border-0 md:bg-transparent md:p-0 md:shadow-none"
          onOpenAutoFocus={(e) => {
            const thumb = (e.target as HTMLElement).querySelector<HTMLElement>(
              '[data-thumb][aria-current="true"]',
            );
            if (!thumb) return;
            e.preventDefault();
            thumb.focus();
          }}
          onKeyDown={(e) => {
            const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
            if (open !== null && by)
              show(
                (open + by + images.length) % images.length,
                e.currentTarget,
              );
          }}
        >
          <DialogTitle className="sr-only">{name}</DialogTitle>
          {open !== null && (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={images[open]}
                alt={alt(open)}
                draggable={false}
                className="mx-auto max-h-[calc(85dvh-8rem)] w-auto max-w-full rounded-2xl select-none md:rounded-[2rem]"
              />
              {images.length > 1 && (
                <ScrollFade className="mx-auto flex w-fit max-w-full gap-3 p-1">
                  {images.map((src, i) => (
                    <button
                      key={src}
                      type="button"
                      data-thumb
                      onClick={() => setOpen(i)}
                      aria-label={alt(i)}
                      aria-current={i === open}
                      className={cn(
                        "w-20 shrink-0 cursor-pointer overflow-hidden rounded-xl transition-opacity md:w-32",
                        i === open
                          ? "ring-2 ring-foreground"
                          : "opacity-50 hover:opacity-100",
                      )}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={src}
                        alt=""
                        draggable={false}
                        className="aspect-16/10 w-full object-cover select-none"
                      />
                    </button>
                  ))}
                </ScrollFade>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}

/** How far the page's own column sits from the edges of the page, so a row can run past it. */
function useBleed(ref: React.RefObject<HTMLElement | null>) {
  const [bleed, setBleed] = React.useState({ left: 0, right: 0 });
  React.useEffect(() => {
    const column = ref.current;
    const page = column?.closest("main");
    if (!column || !page) return;
    const measure = () => {
      const c = column.getBoundingClientRect();
      const p = page.getBoundingClientRect();
      setBleed({
        left: Math.max(0, Math.round(c.left - p.left)),
        right: Math.max(0, Math.round(p.right - c.right)),
      });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(page);
    observer.observe(column);
    return () => observer.disconnect();
  }, [ref]);
  return bleed;
}
