"use client";

import * as React from "react";
import Link, { useLinkStatus } from "@/components/ui/link";
import { ChevronRight } from "lucide-react";
import { animate, motion, useReducedMotionConfig } from "motion/react";
import { useTranslations } from "next-intl";
import type { NavItem } from "./nav-config/nav-item";
import { useNavSections } from "./use-nav-sections";
import { backOutOf } from "./navigation-history";
import { useRetapRefresh } from "./scroll-to-top";
import { useActiveDeployments } from "./deploy-activity";
import { useUpstreamUpdate } from "./update-state";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { StatusDot } from "@/components/shared/status-badge";
import { AppLogo } from "@/components/shared/project-logo";
import { DatabaseLogo } from "@/components/storage/database-logo";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  useSlidingRect,
  SlidingBackground,
} from "@/components/ui/sliding-underline";
import { Spinner } from "@/components/ui/spinner";
import { EASE_OUT, EXPAND, FADE, railFade } from "@/components/motion/presets";

type Menu = ReturnType<typeof useNavSections>["menu"];
const DEPTH: Record<Menu, number> = {
  main: 0,
  home: 0,
  settings: 1,
  service: 1,
  "service-settings": 2,
  extension: 1,
  instance: 2,
};

// Outside the component: the instance area has a layout of its own, so its sidebar mounts anew.
let shownMenu: Menu | null = null;

/** How far to the side `menu` comes in from, after the one shown before; 0 when it was there already. */
export function slideInto(menu: Menu): number {
  const from = shownMenu;
  shownMenu = menu;
  if (!from || from === menu) return 0;
  return DEPTH[menu] >= DEPTH[from] ? 20 : -20;
}

export function SidebarNav({
  onNavigate,
  collapsed = false,
  capabilities = [],
  isAdmin = false,
}: {
  onNavigate?: () => void;
  collapsed?: boolean;
  capabilities?: string[];
  isAdmin?: boolean;
}) {
  const t = useTranslations("shell.nav");
  const tu = useTranslations("shell.update");
  const {
    pathname,
    menu,
    sections: rendered,
  } = useNavSections(capabilities, isAdmin);
  const deploying = useActiveDeployments();
  const upstream = useUpstreamUpdate();
  const retap = useRetapRefresh();

  function handleNavClick(
    item: NavItem,
    e: React.MouseEvent<HTMLAnchorElement>,
  ) {
    if (retap(e)) return;
    if (
      item.back &&
      e.button === 0 &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.shiftKey &&
      !e.altKey
    ) {
      const slug = pathname.match(/^\/apps\/([^/]+)/)?.[1];
      const dbId = pathname.match(/^\/storage\/databases\/([^/]+)/)?.[1];
      const prefix = slug
        ? `/apps/${slug}`
        : dbId
          ? `/storage/databases/${dbId}`
          : pathname.startsWith("/settings")
            ? "/settings"
            : null;
      // An area that opens from here leads back here: it is no way out.
      const toArea = rendered.some((s) => s.items.some((i) => i.outsideTeam));
      if (prefix && backOutOf(prefix, toArea) !== "none") e.preventDefault();
    }
    onNavigate?.();
  }

  const navRef = React.useRef<HTMLElement | null>(null);
  const still = useReducedMotionConfig();
  // A sub-menu slides in from the right, going back slides in from the left.
  React.useLayoutEffect(() => {
    const dx = slideInto(menu);
    if (!dx || still || !navRef.current) return;
    void animate(
      navRef.current,
      { opacity: [0, 1], x: [dx, 0] },
      { duration: 0.24, ease: EASE_OUT },
    );
  }, [menu, still]);

  const signature = rendered
    .map((s) => s.items.map((i) => i.href).join(","))
    .join("|");
  const bgRect = useSlidingRect(
    navRef,
    () =>
      navRef.current?.querySelector<HTMLElement>('[data-active="true"]') ??
      null,
    [pathname, signature, collapsed],
  );

  function isActive(href: string, exact?: boolean) {
    if (exact) return pathname === href;
    return pathname === href || pathname.startsWith(href + "/");
  }

  return (
    <nav ref={navRef} className="relative isolate flex flex-col px-2 pt-1 pb-3">
      <SlidingBackground rect={bgRect} className="rounded-lg" />
      {rendered.map((section, i) => (
        <div
          key={i}
          className={cn(
            "flex flex-col gap-0.5",
            rendered[i - 1]?.backLink && "pt-0.5",
          )}
        >
          {i > 0 && !rendered[i - 1]?.backLink && !section.title && (
            <hr className="my-2 border-t border-sidebar-border" />
          )}
          {section.title && (
            <SectionTitle
              hidden={collapsed}
              first={i === 0 || !!rendered[i - 1]?.backLink}
            >
              {t(`section.${section.title}`)}
            </SectionTitle>
          )}
          {section.items.map((item) => {
            const active = isActive(item.href, item.exact);
            const Icon = item.icon;
            const iconless = !!section.iconless && !collapsed;
            const label = item.text ?? t(`label.${item.label}`);
            if (item.disabledReason) {
              return (
                <Tooltip key={item.href} delayDuration={collapsed ? 0 : 400}>
                  <TooltipTrigger asChild>
                    <span
                      aria-disabled="true"
                      aria-label={label}
                      className={cn(
                        "group relative z-10 flex h-10 cursor-default items-center gap-2.5 overflow-hidden rounded-lg px-3 text-sm whitespace-nowrap text-muted-foreground/50",
                      )}
                    >
                      <IconSlot hidden={iconless}>
                        <Icon className="size-4 shrink-0" />
                      </IconSlot>
                      <NavLabel hidden={collapsed}>{label}</NavLabel>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="right">
                    {t(`disabled.${item.disabledReason}`)}
                  </TooltipContent>
                </Tooltip>
              );
            }
            const deployingTip =
              item.href === "/deployments" && deploying > 0
                ? t("deploying", { count: deploying })
                : null;
            const updateTip =
              upstream?.target && item.href === "/settings/platform"
                ? tu("available", {
                    product: "Deplo",
                    version: upstream.target,
                  })
                : null;
            return (
              <Tooltip key={item.href} delayDuration={collapsed ? 0 : 400}>
                <TooltipTrigger asChild>
                  <Link
                    href={item.href}
                    outsideTeam={item.outsideTeam}
                    onClick={(e) => handleNavClick(item, e)}
                    aria-label={
                      deployingTip ? `${label}, ${deployingTip}` : label
                    }
                    data-active={active ? "true" : undefined}
                    className={cn(
                      "group relative z-10 flex h-10 cursor-pointer items-center gap-2.5 overflow-hidden rounded-lg px-3 text-sm whitespace-nowrap transition-colors",
                      active
                        ? "text-foreground"
                        : "text-muted-foreground hover:bg-surface hover:text-foreground focus-visible:bg-surface",
                    )}
                  >
                    <IconSlot hidden={iconless}>
                      <NavIcon item={item} active={active} />
                    </IconSlot>
                    <NavLabel hidden={collapsed}>{label}</NavLabel>
                    {item.submenu && <SubmenuChevron hidden={collapsed} />}
                    {iconless && <NavPending />}
                    {updateTip &&
                      (collapsed ? (
                        <span className="absolute top-1 right-1 size-2 rounded-full bg-[var(--success)]" />
                      ) : (
                        <span className="ml-auto size-2 shrink-0 rounded-full bg-[var(--success)]" />
                      ))}
                    {deployingTip &&
                      (collapsed ? (
                        <StatusDot
                          status="building"
                          className="absolute top-1 right-1"
                        />
                      ) : (
                        <Badge
                          variant="warning"
                          className="ml-auto gap-1.5 px-1.5 py-0 tabular-nums"
                        >
                          <StatusDot status="building" />
                          {deploying}
                        </Badge>
                      ))}
                  </Link>
                </TooltipTrigger>
                <TooltipContent side="right">
                  {deployingTip ??
                    (collapsed || item.text
                      ? label
                      : (updateTip ?? t(`tip.${item.tooltip}`)))}
                </TooltipContent>
              </Tooltip>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

/** In the rail a title is only blank space, so it folds into the divider untitled sections use. */
export function SectionTitle({
  hidden,
  first,
  children,
}: {
  hidden: boolean;
  first: boolean;
  children: React.ReactNode;
}) {
  return (
    <motion.div
      className="relative overflow-hidden"
      initial={false}
      animate={{ height: !hidden ? "auto" : first ? 0 : 17 }}
      transition={EXPAND}
    >
      {!first && (
        <motion.hr
          className="absolute inset-x-0 top-2 border-t border-sidebar-border"
          {...railFade(!hidden)}
        />
      )}
      <p
        className={cn(
          "px-3 pb-1 text-xs whitespace-nowrap text-muted-foreground",
          first ? "pt-1" : "pt-5",
        )}
      >
        <NavLabel hidden={hidden}>{children}</NavLabel>
      </p>
    </motion.div>
  );
}

export function NavLabel({
  hidden,
  children,
}: {
  hidden: boolean;
  children: React.ReactNode;
}) {
  return <motion.span {...railFade(hidden)}>{children}</motion.span>;
}

// An iconless menu grows its icons in the rail; -mr-2.5 cancels the gap.
function IconSlot({
  hidden,
  children,
}: {
  hidden: boolean;
  children: React.ReactNode;
}) {
  return (
    <motion.span
      className="flex shrink-0 overflow-hidden"
      initial={false}
      animate={{
        width: hidden ? 0 : 16,
        marginInlineEnd: hidden ? "-10px" : "0px",
        opacity: hidden ? 0 : 1,
      }}
      transition={EXPAND}
    >
      {children}
    </motion.span>
  );
}

const Chevron = motion.create(ChevronRight);

export function SubmenuChevron({ hidden = false }: { hidden?: boolean }) {
  return (
    <Chevron
      className="ml-auto size-4 shrink-0 text-muted-foreground group-hover:text-foreground"
      {...railFade(hidden)}
    />
  );
}

const SPINNER_DELAY_MS = 150;
const SPINNER_HOLD_MS = 300;

function useSlowPending(): boolean {
  const { pending } = useLinkStatus();
  const [shown, setShown] = React.useState(false);
  React.useEffect(() => {
    const t = setTimeout(
      () => setShown(pending),
      pending ? SPINNER_DELAY_MS : SPINNER_HOLD_MS,
    );
    return () => clearTimeout(t);
  }, [pending]);
  return shown;
}

function NavIcon({ item, active }: { item: NavItem; active: boolean }) {
  const spinning = useSlowPending();
  const Icon = item.icon;
  if (spinning) return <NavSpinner />;
  if (item.mark) return <NavMark mark={item.mark} />;
  return (
    <Icon
      className={cn(
        "size-4 shrink-0",
        active
          ? "text-foreground"
          : "text-muted-foreground group-hover:text-foreground",
      )}
    />
  );
}

function NavPending() {
  return useSlowPending() ? <NavSpinner className="ml-auto" /> : null;
}

function NavSpinner({ className }: { className?: string }) {
  return (
    <motion.span
      className={cn(
        "flex size-4 shrink-0 items-center justify-center",
        className,
      )}
      {...FADE}
    >
      <Spinner className="size-4 text-muted-foreground" />
    </motion.span>
  );
}

function NavMark({ mark }: { mark: NonNullable<NavItem["mark"]> }) {
  return (
    <span className="flex size-4 shrink-0 items-center justify-center">
      {mark.kind === "database" ? (
        <DatabaseLogo type={mark.type} logo={mark.logo} size={16} />
      ) : (
        <AppLogo logo={mark.logo} size={16} />
      )}
    </span>
  );
}
