"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { ArrowUpRight, ChevronLeft, ChevronRight } from "lucide-react";
import Link from "@/components/ui/link";
import { Button } from "@/components/ui/button";
import { fadeMask, useEdgeFade } from "@/components/ui/scroll-fade";
import { CategoryIcon } from "@/components/templates/category-icon";
import { LogoGlow, LogoTile } from "@/components/templates/logo-tile";
import { deployHref } from "@/components/templates/template-lockup";
import { auroraProps } from "@/components/templates/veil";
import type { StoreTemplate } from "@/components/templates/template-card";
import { templateHref, type OverviewPlacement } from "@/lib/overview-links";
import { cn } from "@/lib/utils";

export interface Feature {
  template: StoreTemplate;
  headline: string;
}

/** The storefront's stories as wide banners, one at a time with the next one peeking. */
export function FeaturedGallery({
  features,
  placement,
  canDeploy,
}: {
  features: Feature[];
  placement: OverviewPlacement | null;
  canDeploy: boolean;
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
    <section aria-label={t("featured")} className="space-y-3">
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
            <FeaturedBanner
              {...f}
              placement={placement}
              canDeploy={canDeploy}
            />
          </div>
        ))}
      </div>
      {many && (
        <div className="flex items-center justify-center gap-3">
          <GalleryArrow
            direction={-1}
            disabled={active === 0}
            onClick={() => go(active - 1)}
          />
          <div className="flex items-center gap-1.5">
            {features.map((f, i) => (
              <button
                key={f.template.slug}
                type="button"
                onClick={() => go(i)}
                aria-label={f.template.name}
                aria-current={i === active}
                className={cn(
                  "size-2 cursor-pointer rounded-full transition-colors",
                  i === active
                    ? "bg-foreground"
                    : "bg-border hover:bg-muted-foreground",
                )}
              />
            ))}
          </div>
          <GalleryArrow
            direction={1}
            disabled={active === features.length - 1}
            onClick={() => go(active + 1)}
          />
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
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={direction === -1 ? t("scrollLeft") : t("scrollRight")}
      className="flex size-8 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent"
    >
      <Icon className="size-4" />
    </button>
  );
}

function FeaturedBanner({
  template,
  headline,
  placement,
  canDeploy,
}: Feature & { placement: OverviewPlacement | null; canDeploy: boolean }) {
  const t = useTranslations("templates");
  const aurora = auroraProps(template.accent);
  return (
    <article
      style={aurora.style}
      className={cn(
        "relative isolate grid h-80 overflow-hidden rounded-3xl border border-border md:h-[22rem] md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]",
        aurora.className,
      )}
    >
      <LogoGlow src={template.logo} className="-start-20 -top-28 size-96" />
      <div className="flex min-w-0 flex-col justify-between gap-6 p-6 md:p-8">
        <div>
          <h3 className="line-clamp-3 max-w-[16ch] text-3xl leading-[1.1] font-semibold tracking-tight text-balance md:text-4xl">
            <Link
              href={templateHref(template.slug, placement)}
              className="outline-none after:absolute after:inset-0 after:rounded-3xl focus-visible:underline"
            >
              {headline}
            </Link>
          </h3>
          <p className="mt-3 line-clamp-2 max-w-md text-sm leading-relaxed text-balance text-foreground/75">
            {template.shortDescription}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <LogoTile
            src={template.logo}
            accent={template.accent}
            size={44}
            logoSize={30}
            className="rounded-xl"
            glass
          />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{template.name}</p>
            <p className="flex items-center gap-1 text-xs text-foreground/70">
              <CategoryIcon
                icon={template.category.icon}
                className="size-3.5"
              />
              <span className="truncate">{template.category.name}</span>
            </p>
          </div>
          {canDeploy && (
            <Button
              asChild
              size="sm"
              className="relative z-10 shrink-0 rounded-full px-4"
            >
              <Link href={deployHref(template, placement)}>
                {t("deploy")}
                <ArrowUpRight className="size-4" />
              </Link>
            </Button>
          )}
        </div>
      </div>
      <div aria-hidden className="relative hidden md:block">
        {template.screenshot ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={template.screenshot}
            alt=""
            draggable={false}
            className="absolute start-0 top-10 w-[150%] max-w-none rounded-2xl border border-foreground/15 shadow-2xl select-none"
          />
        ) : (
          <div className="flex h-full items-center justify-center">
            <LogoTile
              src={template.logo}
              accent={template.accent}
              size={132}
              logoSize={92}
              className="rounded-[2rem]"
              glass
            />
          </div>
        )}
      </div>
    </article>
  );
}
