"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { TemplateRail } from "@/components/templates/template-rail";

/** A template's screenshots in a rail; one opens full size, arrows step through the rest. */
export function TemplateGallery({
  images,
  name,
}: {
  images: string[];
  name: string;
}) {
  const t = useTranslations("templates.gallery");
  const [open, setOpen] = React.useState<number | null>(null);
  const alt = (i: number) => t("alt", { name, n: i + 1 });
  const step = (by: -1 | 1) =>
    setOpen((i) => (i === null ? i : (i + by + images.length) % images.length));

  return (
    <>
      <TemplateRail title={t("title")}>
        {images.map((src, i) => (
          <button
            key={src}
            type="button"
            onClick={() => setOpen(i)}
            className="block w-[80vw] cursor-zoom-in overflow-hidden rounded-2xl border border-border sm:w-md lg:w-xl"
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
        ))}
      </TemplateRail>

      <Dialog open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent
          className="gap-3 p-3 md:max-w-6xl"
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") step(-1);
            if (e.key === "ArrowRight") step(1);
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
                className="w-full rounded-2xl select-none"
              />
              {images.length > 1 && (
                <div className="flex items-center justify-center gap-3">
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t("previous")}
                    onClick={() => step(-1)}
                  >
                    <ChevronLeft className="size-4" />
                  </Button>
                  <span className="text-sm text-muted-foreground tabular-nums">
                    {t("position", { n: open + 1, total: images.length })}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t("next")}
                    onClick={() => step(1)}
                  >
                    <ChevronRight className="size-4" />
                  </Button>
                </div>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
