"use client";

import * as React from "react";
import Link from "@/components/ui/link";

import { useFlatPathname } from "@/lib/nav";
import { PanelLeftClose, PanelLeftOpen, Settings } from "lucide-react";
import { useTranslations } from "next-intl";
import { motion } from "motion/react";
import { BrandLogo, BrandMark, PoweredBy } from "@/components/brand/brand-logo";
import { sidebarMenuFor } from "@/components/layout/nav-config/active-route";
import { useInstanceArea } from "./extension-pages";
import { NavLabel, SidebarNav, SubmenuChevron } from "./sidebar-nav";
import { SidebarTips } from "./sidebar-tips";
import { RAIL_WIDTH, scrollFadeMask, useSidebar } from "./sidebar-state";
import {
  PaletteKbd,
  SearchTrigger,
} from "@/components/command-palette/palette-kbd";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { EXPAND, railFade } from "@/components/motion/presets";

function useScrollFade(ref: React.RefObject<HTMLElement | null>) {
  const [mask, setMask] = React.useState<string>();
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () =>
      setMask(scrollFadeMask(el.scrollTop, el.clientHeight, el.scrollHeight));
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    for (const child of el.children) ro.observe(child);
    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, [ref]);
  return mask;
}

const FOOTER_LINK =
  "group flex h-10 w-full cursor-pointer items-center gap-2.5 overflow-hidden rounded-lg px-3 text-left text-sm whitespace-nowrap text-muted-foreground transition-colors hover:bg-surface hover:text-foreground focus-visible:bg-surface";

export function Sidebar({
  capabilities = [],
  isAdmin = false,
  hasSecondFactor = true,
  announceV1 = false,
  search = true,
}: {
  capabilities?: string[];
  isAdmin?: boolean;
  hasSecondFactor?: boolean;
  announceV1?: boolean;
  // The palette searches the active team; the instance area has none.
  search?: boolean;
}) {
  const pathname = useFlatPathname();
  const { menu } = sidebarMenuFor(pathname);
  const { open: inInstanceArea } = useInstanceArea(pathname);
  const {
    mode,
    hydrated,
    width,
    peek,
    dragging,
    following,
    toggle,
    startResize,
    resetWidth,
  } = useSidebar();
  const t = useTranslations("shell");
  const rail = mode === "rail";
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const mask = useScrollFade(scrollRef);
  // A new menu opens at its top, or low enough to show the active page.
  React.useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const active = el.querySelector<HTMLElement>('[data-active="true"]');
    el.scrollTop = active
      ? active.offsetTop + active.offsetHeight + 12 - el.clientHeight
      : 0;
  }, [menu]);
  const tipDelay = rail ? 0 : 400;
  const resize = hydrated && !following ? EXPAND : { duration: 0 };
  return (
    <motion.aside
      initial={false}
      animate={{ width: rail ? RAIL_WIDTH : width - peek }}
      transition={resize}
      className="sticky top-0 hidden h-screen shrink-0 overflow-hidden border-r border-sidebar-border bg-sidebar md:block"
    >
      <motion.div
        initial={false}
        animate={{ width: rail ? RAIL_WIDTH : width }}
        transition={resize}
        className="flex h-full flex-col"
      >
        <div className="flex h-14 items-center pr-2 pl-5">
          <Link
            href="/"
            className="relative cursor-pointer"
            aria-label={t("home")}
          >
            <motion.span {...railFade(rail)}>
              <BrandLogo />
            </motion.span>
            {/* Centred in the rail, 2px left of the wordmark's edge. */}
            <motion.span
              className="absolute top-1/2 -left-0.5 flex -translate-y-1/2"
              {...railFade(!rail)}
            >
              <BrandMark />
            </motion.span>
          </Link>
        </div>

        {search && (
          <div className="px-2 pb-1">
            <Tooltip delayDuration={tipDelay}>
              <TooltipTrigger asChild>
                <SearchTrigger compact={rail} />
              </TooltipTrigger>
              <TooltipContent side="right">
                {t("search")}
                <PaletteKbd className="ml-1.5" />
              </TooltipContent>
            </Tooltip>
          </div>
        )}

        <div
          ref={scrollRef}
          style={{ maskImage: mask }}
          className="scrollbar-none flex-1 overflow-x-hidden overflow-y-auto"
        >
          <SidebarNav
            collapsed={rail}
            capabilities={capabilities}
            isAdmin={isAdmin}
          />
        </div>

        {menu === "main" && (
          <motion.div
            inert={rail}
            className="overflow-hidden px-2"
            initial={false}
            animate={{ height: rail ? 0 : "auto", opacity: rail ? 0 : 1 }}
            transition={EXPAND}
          >
            {/* Expanded width, so the card never rewraps while it folds. */}
            <div className="pb-2" style={{ width: width - 16 }}>
              <SidebarTips
                hasSecondFactor={hasSecondFactor}
                capabilities={capabilities}
                isAdmin={isAdmin}
                announceV1={announceV1}
              />
            </div>
          </motion.div>
        )}

        <hr className="mx-2 border-t border-sidebar-border" />
        <div className="space-y-0.5 p-2">
          {/* The instance area leads to Settings from its own menu. */}
          {menu === "main" && !inInstanceArea && (
            <Tooltip delayDuration={tipDelay}>
              <TooltipTrigger asChild>
                <Link
                  href="/settings"
                  aria-label={t("nav.label.settings")}
                  className={FOOTER_LINK}
                >
                  <Settings className="size-4 shrink-0 group-hover:text-foreground" />
                  <NavLabel hidden={rail}>{t("nav.label.settings")}</NavLabel>
                  <SubmenuChevron hidden={rail} />
                </Link>
              </TooltipTrigger>
              <TooltipContent side="right">
                {t("nav.label.settings")}
              </TooltipContent>
            </Tooltip>
          )}
          <Tooltip delayDuration={tipDelay}>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={toggle}
                aria-label={rail ? t("expand") : t("collapse")}
                className={FOOTER_LINK}
              >
                {rail ? (
                  <PanelLeftOpen className="size-4 shrink-0 group-hover:text-foreground" />
                ) : (
                  <PanelLeftClose className="size-4 shrink-0 group-hover:text-foreground" />
                )}
                <NavLabel hidden={rail}>{t("collapseShort")}</NavLabel>
                <motion.kbd
                  className="ml-auto font-sans text-xs text-muted-foreground/70"
                  {...railFade(rail)}
                >
                  [
                </motion.kbd>
              </button>
            </TooltipTrigger>
            <TooltipContent side="right">
              {rail ? t("expand") : t("collapse")}
              <kbd className="ml-1.5 font-sans text-xs text-muted-foreground/70">
                [
              </kbd>
            </TooltipContent>
          </Tooltip>
          <PoweredBy
            className={cn(
              "block truncate px-3 pt-1.5 pb-0.5",
              rail && "invisible",
            )}
          />
        </div>
      </motion.div>

      <div
        onPointerDown={startResize}
        onDoubleClick={resetWidth}
        title={t("resetWidth")}
        role="separator"
        aria-orientation="vertical"
        aria-label={t("resize")}
        className={cn(
          "absolute top-0 right-0 z-20 h-full w-1.5 cursor-col-resize touch-none transition-colors hover:bg-border",
          dragging && "bg-ring",
        )}
      />
    </motion.aside>
  );
}
