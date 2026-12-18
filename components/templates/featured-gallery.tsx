"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { motion } from "motion/react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "@/components/ui/link";
import { Button } from "@/components/ui/button";
import { fadeMask, useEdgeFade } from "@/components/ui/scroll-fade";
import { LogoTile } from "@/components/templates/logo-tile";
import type { StoreTemplate } from "@/components/templates/store-template";
import { templateHref, type OverviewPlacement } from "@/lib/overview-links";
import { cn } from "@/lib/utils";

export interface Feature {
  template: StoreTemplate;
  headline: string;
  image?: string;
  tone?: "dark" | "light";
}

/** The storefront's stories as wide banners, one at a time with the next one peeking. */
export function FeaturedGallery({
  features,
  placement,
}: {
  features: Feature[];
  placement: OverviewPlacement | null;
}) {
  const t = useTranslations("templates");
  const { ref, edges, onScroll } = useEdgeFade();
  const [active, setActive] = React.useState(0);
  const many = features.length > 1;

  const slideAt = (i: number) =>
    ref.current?.children[i] as HTMLElement | undefined;
  const go = (i: number) => {
    const el = ref.current;
    const slide = slideAt(i);
    if (el && slide)
      el.scrollTo({
        left: slide.offsetLeft - el.offsetLeft,
        behavior: "smooth",
      });
  };
  const track = () => {
    onScroll();
    const el = ref.current;
    const first = slideAt(0);
    if (!el || !first) return;
    const i = Math.round(el.scrollLeft / first.offsetWidth);
    setActive(Math.min(features.length - 1, Math.max(0, i)));
  };

  return (
    <section aria-label={t("featured")} className="space-y-4">
      <div
        ref={ref}
        onScroll={track}
        style={fadeMask(0, edges.right)}
        className="-ms-4 scrollbar-none flex snap-x snap-mandatory overflow-x-auto"
      >
        {features.map((f) => (
          <div
            key={f.template.slug}
            className={cn(
              "w-full shrink-0 snap-start ps-4",
              many && "w-[90%] md:w-[88%] xl:w-[80%]",
            )}
          >
            <FeaturedBanner {...f} placement={placement} />
          </div>
        ))}
      </div>
      {many && (
        <div className="flex items-center justify-between gap-3">
          <div className="flex h-10 items-center rounded-full bg-secondary px-2.5">
            {features.map((f, i) => (
              <button
                key={f.template.slug}
                type="button"
                onClick={() => go(i)}
                aria-label={f.template.name}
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
            <GalleryArrow
              direction={-1}
              disabled={active === 0}
              onClick={() => go(active - 1)}
            />
            <GalleryArrow
              direction={1}
              disabled={active === features.length - 1}
              onClick={() => go(active + 1)}
            />
          </div>
        </div>
      )}
    </section>
  );
}

function GalleryArrow({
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

/** A story: its own picture when the storefront has one, otherwise the app's screenshot or icon on a plain card. */
function FeaturedBanner({
  template,
  headline,
  image,
  tone,
  placement,
}: Feature & { placement: OverviewPlacement | null }) {
  const bare = !image && !template.screenshot;
  return (
    <article
      className={cn(
        "relative isolate flex h-96 overflow-hidden rounded-3xl md:h-[26rem]",
        !image && "bg-secondary",
        image && (tone === "light" ? "text-black" : "text-white"),
      )}
    >
      {image && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={image}
          alt=""
          draggable={false}
          className="absolute inset-0 -z-10 size-full object-cover object-left select-none"
        />
      )}
      <div className="flex w-full flex-col justify-center p-6 md:w-[46%] md:p-10">
        <LogoTile
          src={template.logo}
          accent={template.accent}
          size={96}
          logoSize={64}
          className={cn(
            "rounded-3xl shadow-xl",
            bare && "md:hidden",
            // The picture, not the theme, decides the glass.
            image && (tone === "light" ? "bg-white" : "dark bg-black/30"),
          )}
          glass={!!image}
        />
        <p className="mt-5 text-base font-medium opacity-75 md:text-lg">
          {template.name}
        </p>
        <h3 className="mt-1 line-clamp-3 max-w-[16ch] text-3xl leading-[1.1] font-semibold tracking-tight text-balance md:text-4xl">
          <Link
            href={templateHref(template.slug, placement)}
            className="outline-none after:absolute after:inset-0 after:rounded-3xl focus-visible:underline"
          >
            {headline}
          </Link>
        </h3>
      </div>
      {!image && (
        <div aria-hidden className="relative hidden flex-1 md:block">
          {template.screenshot ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={template.screenshot}
              alt=""
              draggable={false}
              className="absolute start-0 top-12 w-[150%] max-w-none rounded-2xl shadow-2xl select-none"
            />
          ) : (
            <div className="flex h-full items-center justify-center">
              <LogoTile
                src={template.logo}
                accent={template.accent}
                size={176}
                logoSize={120}
                className="rounded-[2.5rem] bg-card shadow-xl"
              />
            </div>
          )}
        </div>
      )}
    </article>
  );
}
