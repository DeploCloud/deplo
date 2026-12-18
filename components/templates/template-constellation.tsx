"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { ArrowRight, Search } from "lucide-react";
import { motion } from "motion/react";
import Link from "@/components/ui/link";
import { LogoImage } from "@/components/shared/project-logo";
import { plateClass } from "@/components/templates/veil";
import { TemplateSuggest } from "@/components/templates/template-suggest";
import type { StoreTemplate } from "@/components/templates/template-card";
import {
  demoFrame,
  firstHold,
  matchesQuery,
  placeTiles,
  rankMatches,
  scatter,
  type Spot,
} from "@/components/templates/constellation";
import type { Storefront } from "@/lib/templates/types";
import { cn } from "@/lib/utils";

const MotionLink = motion.create(Link);
// A tile's logo and name show while it is lit, hovered or keyboard-focused.
const SHOWN = { rest: { opacity: 0 }, lit: { opacity: 1 } };
const FADE = { duration: 0.3, ease: [0.4, 0, 0.2, 1] } as const;

type Box = {
  left: number;
  right: number;
  top: number;
  bottom: number;
  tile: number;
};

const silhouette = (src: string) => {
  const mask = `url(${JSON.stringify(src)}) center / contain no-repeat`;
  return { mask, WebkitMask: mask };
};

// A dashed line from a tile to the edge of the bar that faces it.
function curve(spot: Spot, box: Box, width: number, height: number) {
  const x = spot.x * width;
  const y = spot.y * height;
  const tx = Math.min(Math.max(x, box.left + 40), box.right - 40);
  const ty = spot.top ? box.top : box.bottom;
  const sy = spot.top ? y + box.tile / 2 + 34 : y - box.tile / 2 - 6;
  const mid = (sy + ty) / 2;
  return `M${x} ${sy} C${x} ${mid}, ${tx} ${mid}, ${tx} ${ty}`;
}

/** The idle bar's example search, paused while the visitor types or the field is out of view. */
function useDemo(searches: string[], running: boolean) {
  const elapsed = React.useRef(firstHold(searches));
  const [frame, setFrame] = React.useState(() =>
    demoFrame(searches, firstHold(searches)),
  );
  React.useEffect(() => {
    if (!running || searches.length < 2) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const start = performance.now() - elapsed.current;
    const id = window.setInterval(() => {
      elapsed.current = performance.now() - start;
      const next = demoFrame(searches, elapsed.current);
      setFrame((prev) =>
        prev.index === next.index &&
        prev.text === next.text &&
        prev.holding === next.holding
          ? prev
          : next,
      );
    }, 40);
    return () => window.clearInterval(id);
  }, [running, searches]);
  return frame;
}

function useInView(ref: React.RefObject<HTMLElement | null>) {
  const [inView, setInView] = React.useState(true);
  React.useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) =>
      setInView(entry.isIntersecting),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return inView;
}

/** The Templates search from md up: a real field, with the storefront's apps around it lighting up as it matches. */
export function TemplateConstellation({
  templates,
  constellation,
  query,
  onQuery,
  onSubmit,
  hrefFor,
  total,
}: {
  templates: StoreTemplate[];
  constellation: Storefront["constellation"];
  query: string;
  onQuery: (next: string) => void;
  onSubmit: () => void;
  hrefFor: (slug: string) => string;
  total: number;
}) {
  const field = React.useRef<HTMLDivElement>(null);
  const bar = React.useRef<HTMLFormElement>(null);
  const t = useTranslations("templates.search");
  const [focused, setFocused] = React.useState(false);
  const [geometry, setGeometry] = React.useState<{
    width: number;
    height: number;
    box: Box;
  } | null>(null);

  const bySlug = React.useMemo(
    () => new Map(templates.map((t) => [t.slug, t])),
    [templates],
  );
  const pick = React.useCallback(
    (slugs: string[]) =>
      slugs.flatMap((slug) => {
        const t = bySlug.get(slug);
        return t?.logo ? [t] : [];
      }),
    [bySlug],
  );
  const top = React.useMemo(
    () => pick(constellation.top),
    [pick, constellation.top],
  );
  const bottom = React.useMemo(
    () => pick(constellation.bottom),
    [pick, constellation.bottom],
  );
  const tiles = React.useMemo(() => [...top, ...bottom], [top, bottom]);
  const spots = React.useMemo(
    () => placeTiles(top.length, bottom.length),
    [top.length, bottom.length],
  );
  const backdrop = React.useMemo(
    () => pick(constellation.backdrop),
    [pick, constellation.backdrop],
  );
  const stars = React.useMemo(
    () => scatter(backdrop.length, spots),
    [backdrop.length, spots],
  );
  // An example that lights nothing teaches nothing.
  const searches = React.useMemo(
    () =>
      constellation.searches.filter((q) => rankMatches(tiles, q).length > 0),
    [constellation.searches, tiles],
  );

  const inView = useInView(field);
  const typed = query.trim();
  const [pointed, setPointed] = React.useState<string | null>(null);
  const frame = useDemo(searches, !typed && !focused && !pointed && inView);

  // One tile at a time: the pointed one, else the best match of the search.
  const lit = React.useMemo(() => {
    if (pointed) return pointed;
    // While the field has focus the list under it shows the matches.
    if (focused) return null;
    const q = typed || (frame.holding ? searches[frame.index] : "");
    return q ? (rankMatches(tiles, q)[0]?.slug ?? null) : null;
  }, [pointed, typed, frame, focused, searches, tiles]);
  const found = React.useMemo(
    () => (typed ? templates.filter((t) => matchesQuery(t, typed)).length : 0),
    [templates, typed],
  );

  React.useEffect(() => {
    const el = field.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const f = el.getBoundingClientRect();
      const b = bar.current?.getBoundingClientRect();
      const tile =
        el.querySelector("[data-tile]")?.getBoundingClientRect().width ?? 64;
      if (!b) return;
      setGeometry({
        width: f.width,
        height: f.height,
        box: {
          left: b.left - f.left,
          right: b.right - f.left,
          top: b.top - f.top,
          bottom: b.bottom - f.top,
          tile,
        },
      });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={field} className="relative h-[440px] max-md:hidden">
      <div
        aria-hidden
        className="absolute inset-0 bg-[radial-gradient(circle,var(--border)_1px,transparent_1.4px)] [mask-image:radial-gradient(ellipse_55%_60%_at_50%_50%,#000_20%,transparent_85%)] [background-size:7px_7px]"
      />
      <div
        aria-hidden
        className="absolute inset-0 [mask-image:radial-gradient(ellipse_62%_70%_at_50%_50%,#000_45%,transparent_92%)]"
      >
        {stars.map((star, i) => (
          <span
            key={i}
            className={cn(
              "absolute -translate-1/2",
              star.near ? "bg-ring" : "bg-input",
            )}
            style={{
              left: `${star.x * 100}%`,
              top: `${star.y * 100}%`,
              width: star.size,
              height: star.size,
              ...silhouette(backdrop[i % backdrop.length].logo!),
            }}
          />
        ))}
      </div>

      <svg
        aria-hidden
        className="pointer-events-none absolute inset-0 size-full"
      >
        {geometry &&
          tiles.map((t, i) => (
            <motion.path
              key={t.slug}
              d={curve(spots[i], geometry.box, geometry.width, geometry.height)}
              fill="none"
              stroke="var(--muted-foreground)"
              strokeWidth="1.5"
              strokeDasharray="4 6"
              initial={false}
              animate={{ opacity: lit === t.slug ? 1 : 0 }}
              transition={FADE}
            />
          ))}
      </svg>

      {tiles.map((t, i) => {
        const point = () => setPointed(t.slug);
        const unpoint = () =>
          setPointed((cur) => (cur === t.slug ? null : cur));
        return (
          <MotionLink
            key={t.slug}
            href={hrefFor(t.slug)}
            aria-label={t.name}
            initial={false}
            animate={lit === t.slug ? "lit" : "rest"}
            onPointerEnter={point}
            onPointerLeave={unpoint}
            onFocus={point}
            onBlur={unpoint}
            className="absolute -translate-1/2 rounded-[18px] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background"
            style={{
              left: `${spots[i].x * 100}%`,
              top: `${spots[i].y * 100}%`,
            }}
          >
            <span
              data-tile=""
              className="relative flex size-16 items-center justify-center"
            >
              <span
                aria-hidden
                className="size-8 bg-ring"
                style={silhouette(t.logo!)}
              />
              <motion.span
                variants={SHOWN}
                transition={FADE}
                className="absolute inset-0 flex items-center justify-center rounded-[18px] border-2 border-border bg-card"
              >
                {/* 40 minus LogoImage's p-1 is the 32px the silhouette fills. */}
                <LogoImage
                  src={t.logo}
                  size={40}
                  className={cn("tpl-logo", plateClass(t.accent))}
                  fallback={null}
                />
              </motion.span>
            </span>
            <motion.span
              aria-hidden
              variants={SHOWN}
              transition={FADE}
              className="absolute top-[calc(100%+10px)] left-1/2 -translate-x-1/2 text-[13px] whitespace-nowrap"
            >
              {t.name}
            </motion.span>
          </MotionLink>
        );
      })}

      <TemplateSuggest
        templates={templates}
        query={query}
        hrefFor={hrefFor}
        onSeeAll={onSubmit}
      >
        {(suggest) => (
          <form
            ref={bar}
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              onSubmit();
            }}
            className="absolute top-1/2 left-1/2 flex h-14 w-[min(540px,calc(100%-1rem))] -translate-1/2 items-center gap-3 rounded-full border-2 border-border bg-card pr-2 pl-5 transition-colors focus-within:border-ring"
          >
            <Search className="size-5 shrink-0 text-muted-foreground" />
            <div className="relative flex min-w-0 flex-1 items-center">
              <input
                {...suggest}
                type="search"
                value={query}
                onChange={(e) => onQuery(e.target.value)}
                onFocus={(e) => {
                  suggest.onFocus?.(e);
                  setFocused(true);
                }}
                onBlur={() => setFocused(false)}
                aria-label={t("label")}
                placeholder={focused ? t("label") : ""}
                className="w-full min-w-0 bg-transparent text-lg outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
              />
              {!query && !focused && (
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-0 flex items-center truncate text-lg text-muted-foreground opacity-60"
                >
                  {frame.text}
                </span>
              )}
            </div>
            {typed && (
              <span className="shrink-0 text-sm text-muted-foreground tabular-nums">
                {t("found", { found, total })}
              </span>
            )}
            <button
              type="submit"
              aria-label={t("submit")}
              className="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full bg-primary text-primary-foreground transition-opacity hover:opacity-90"
            >
              <ArrowRight className="size-4.5" />
            </button>
          </form>
        )}
      </TemplateSuggest>
    </div>
  );
}
