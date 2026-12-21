"use client";

import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import { fadeMask } from "@/components/ui/scroll-fade";
import { CarouselControls, useCarousel } from "@/components/templates/carousel";
import { LogoTile } from "@/components/templates/logo-tile";
import type { StoreTemplate } from "@/components/templates/store-template";
import { templateHref, type OverviewPlacement } from "@/lib/overview-links";
import { cn } from "@/lib/utils";

export interface Feature {
  template: StoreTemplate;
  headline: string;
  image: string;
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
  const { viewport, edges, ...carousel } = useCarousel({ autoplay: true });
  const many = features.length > 1;

  return (
    <section aria-label={t("featured")} className="space-y-4">
      <div
        ref={viewport}
        style={fadeMask(0, edges.right)}
        className="-ms-4 overflow-hidden"
      >
        <div className="flex touch-pan-y touch-pinch-zoom">
          {features.map((f) => (
            <div
              key={f.template.slug}
              className={cn(
                "w-full shrink-0 ps-4",
                many && "w-[90%] md:w-[88%] xl:w-[80%]",
              )}
            >
              <FeaturedBanner {...f} placement={placement} />
            </div>
          ))}
        </div>
      </div>
      {many && (
        <CarouselControls
          labels={features.map((f) => f.template.name)}
          {...carousel}
        />
      )}
    </section>
  );
}

/** A story on its banner picture, which every story carries. */
function FeaturedBanner({
  template,
  headline,
  image,
  tone,
  placement,
}: Feature & { placement: OverviewPlacement | null }) {
  return (
    <article
      className={cn(
        "relative isolate flex h-96 overflow-hidden rounded-3xl md:h-[26rem]",
        tone === "light" ? "text-black" : "text-white",
      )}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={image}
        alt=""
        draggable={false}
        className="absolute inset-0 -z-10 size-full object-cover object-[left_20%] select-none"
      />
      <div className="flex w-full flex-col justify-center p-6 md:w-[46%] md:p-10">
        <LogoTile
          src={template.logo}
          accent={template.accent}
          size={96}
          logoSize={64}
          className={cn(
            "rounded-3xl shadow-xl",
            // The picture, not the theme, decides the glass.
            tone === "light" ? "bg-white" : "dark bg-black/30",
          )}
          glass
        />
        <p className="mt-5 text-base font-medium opacity-75 md:text-lg">
          {template.name}
        </p>
        <h3 className="mt-1 line-clamp-3 max-w-[16ch] text-3xl leading-[1.1] font-semibold tracking-tight text-balance md:text-4xl">
          <Link
            href={templateHref(template.slug, placement)}
            className="outline-none after:absolute after:inset-0 after:z-10 after:rounded-3xl focus-visible:underline"
          >
            {headline}
          </Link>
        </h3>
      </div>
    </article>
  );
}
