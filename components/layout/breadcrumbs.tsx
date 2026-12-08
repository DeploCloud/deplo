"use client";

import * as React from "react";
import Link from "@/components/ui/link";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  Boxes,
  Check,
  ChevronDown,
  Database as DatabaseIcon,
  Folder as FolderIcon,
  House,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { AppLogo } from "@/components/shared/project-logo";
import { DatabaseLogo } from "@/components/storage/database-logo";
import { useAppNav } from "@/components/apps/app-nav-store";
import type { DatabaseType } from "@/lib/types/database";
import {
  buildBreadcrumb,
  type BreadcrumbGraph,
  type BreadcrumbSegment,
  type DropItem,
} from "@/lib/breadcrumb-model";
import { afterPaint } from "@/lib/after-paint";
import type { NavLabel } from "./nav-config/nav-item";
import { cn } from "@/lib/utils";

const MAX_FOLDER_CRUMBS = 3;

type ShellWords = ReturnType<typeof useTranslations<"shell">>;

// The model names sections, groups and the fixed crumbs by key; user-named crumbs pass through.
function localize(segments: BreadcrumbSegment[], t: ShellWords) {
  const word = (key: string) =>
    t.has(`nav.label.${key as NavLabel}`)
      ? t(`nav.label.${key as NavLabel}`)
      : key;
  const fixed = new Set(["overview", "storage", "section"]);
  return segments.map((seg) => ({
    ...seg,
    name: fixed.has(seg.kind) ? word(seg.name) : seg.name,
    items: seg.items.map((it) => ({
      ...it,
      label: it.kind === "section" ? word(it.label) : it.label,
      group:
        it.group &&
        t(`nav.group.${it.group as "folders" | "projects" | "apps"}`),
    })),
  }));
}

const SLIDE_MS = 200;

export function Breadcrumbs({
  pathname,
  graph,
  capabilities,
  fallback,
}: {
  pathname: string;
  graph: BreadcrumbGraph;
  capabilities: string[];
  fallback: string;
}) {
  const t = useTranslations("shell");
  const params = useSearchParams();
  const searching = Boolean(params.get("q"));
  const openFolderId = searching ? null : params.get("folder");
  const openProjectId = searching ? null : params.get("project");
  const view = params.get("view") === "list" ? "list" : "grid";

  const service = useAppNav();
  const slug = pathname.match(/^\/apps\/([^/]+)/)?.[1] ?? null;

  const appCaps = service?.slug === slug ? service.capabilities : null;
  const capKey = appCaps ? appCaps.join(",") : capabilities.join(",");
  const caps = React.useMemo(() => {
    const set = new Set(capKey ? capKey.split(",") : []);
    return {
      manageEnv: set.has("manage_env"),
      manageBackups: set.has("manage_backups"),
      manageBasicAuth: set.has("manage_basic_auth"),
      managePreviews: set.has("manage_previews"),
    };
  }, [capKey]);

  const segments = buildBreadcrumb(
    { pathname, openFolderId, openProjectId, view },
    graph,
    caps,
    {
      running: service?.running ?? false,
      slugMatches: service?.slug === slug,
    },
  );

  if (!segments) {
    return (
      <span className="hidden items-center gap-2 sm:flex">
        <span className="text-muted-foreground/40">/</span>
        <span className="text-sm text-muted-foreground">{fallback}</span>
      </span>
    );
  }

  return <CrumbTrail display={collapseFolders(localize(segments, t))} />;
}

function CrumbTrail({ display }: { display: BreadcrumbSegment[] }) {
  const t = useTranslations("shell.crumbs");
  const { items, fresh } = useCrumbPresence(display);
  return (
    <nav
      aria-label={t("label")}
      className="hidden min-w-0 items-center text-sm sm:flex"
    >
      {items.map(({ seg, leaving }, i) => (
        <CrumbSlot
          key={seg.key}
          leaving={leaving}
          animateIn={fresh.has(seg.key)}
        >
          <span
            className={cn("shrink-0 text-muted-foreground/40", i > 0 && "ml-1")}
          >
            /
          </span>
          {seg.key === "__ellipsis__" ? (
            <EllipsisCrumb segment={seg} />
          ) : (
            <Crumb
              segment={seg}
              isCurrent={!leaving && seg === display[display.length - 1]}
            />
          )}
        </CrumbSlot>
      ))}
    </nav>
  );
}

interface CrumbPresence {
  sig: string;
  segs: BreadcrumbSegment[];
  gone: { seg: BreadcrumbSegment; at: number }[];
  fresh: Set<string>;
}

// A crumb that leaves stays mounted for one slide, so it can collapse instead of vanishing.
function useCrumbPresence(display: BreadcrumbSegment[]) {
  const sig = display.map((s) => s.key).join("\u0000");
  const [state, setState] = React.useState<CrumbPresence>(() => ({
    sig,
    segs: display,
    gone: [],
    fresh: new Set(),
  }));
  if (state.sig !== sig) {
    const now = new Set(display.map((s) => s.key));
    const before = new Set(state.segs.map((s) => s.key));
    setState({
      sig,
      segs: display,
      gone: [
        ...state.gone.filter((g) => !now.has(g.seg.key)),
        ...state.segs
          .map((seg, at) => ({ seg, at }))
          .filter((g) => !now.has(g.seg.key)),
      ],
      fresh: new Set([...now].filter((k) => !before.has(k))),
    });
  }
  React.useEffect(() => {
    if (state.gone.length === 0) return;
    const timer = setTimeout(
      () => setState((s) => ({ ...s, gone: [] })),
      SLIDE_MS,
    );
    return () => clearTimeout(timer);
  }, [state.gone]);

  const items = display.map((seg) => ({ seg, leaving: false }));
  for (const g of [...state.gone].sort((a, b) => a.at - b.at))
    items.splice(Math.min(g.at, items.length), 0, {
      seg: g.seg,
      leaving: true,
    });
  return { items, fresh: state.fresh };
}

function CrumbSlot({
  leaving,
  animateIn,
  children,
}: {
  leaving: boolean;
  animateIn: boolean;
  children: React.ReactNode;
}) {
  const outer = React.useRef<HTMLSpanElement>(null);
  const inner = React.useRef<HTMLSpanElement>(null);
  // A number pins the width while it slides; null is the natural width, which truncates and keeps focus rings whole.
  const [pinned, setPinned] = React.useState<number | null>(
    animateIn ? 0 : null,
  );

  React.useLayoutEffect(() => {
    if (!animateIn) return;
    const to = inner.current?.offsetWidth ?? 0;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const cancel = afterPaint(() => {
      setPinned(to);
      settle = setTimeout(() => setPinned(null), SLIDE_MS);
    });
    return () => {
      cancel();
      clearTimeout(settle);
    };
  }, [animateIn]);

  React.useLayoutEffect(() => {
    if (!leaving) return;
    setPinned(outer.current?.offsetWidth ?? 0);
    return afterPaint(() => setPinned(0));
  }, [leaving]);

  return (
    <span
      ref={outer}
      aria-hidden={leaving || undefined}
      className={cn(
        "flex min-w-0 shrink transition-[width,opacity,translate] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
        pinned === null ? "" : "overflow-hidden",
        pinned === 0
          ? "-translate-x-1.5 opacity-0"
          : "translate-x-0 opacity-100",
        leaving && "pointer-events-none",
      )}
      style={pinned === null ? undefined : { width: pinned }}
    >
      <span
        ref={inner}
        className={cn(
          "flex items-center gap-1",
          pinned === null ? "min-w-0" : "w-max",
        )}
      >
        {children}
      </span>
    </span>
  );
}

function collapseFolders(segments: BreadcrumbSegment[]): BreadcrumbSegment[] {
  const folderIdx = segments
    .map((s, i) => (s.kind === "folder" ? i : -1))
    .filter((i) => i >= 0);
  if (folderIdx.length <= MAX_FOLDER_CRUMBS) return segments;
  const first = folderIdx[0];
  const last = folderIdx[folderIdx.length - 1];
  const middle = segments.slice(first + 1, last);
  const ellipsis: BreadcrumbSegment = {
    key: "__ellipsis__",
    name: "…",
    href: middle[middle.length - 1].href,
    kind: "folder",
    items: middle.map((s) => ({
      id: s.key,
      label: s.name,
      href: s.href,
      kind: "folder" as const,
      current: false,
    })),
  };
  return [...segments.slice(0, first + 1), ellipsis, ...segments.slice(last)];
}

function Crumb({
  segment,
  isCurrent,
}: {
  segment: BreadcrumbSegment;
  isCurrent?: boolean;
}) {
  const hasChoices = segment.items.some((i) => !i.current);
  const home = segment.kind === "overview" && !isCurrent;
  return (
    <span className="flex min-w-0 items-center">
      <Link
        href={segment.href}
        title={segment.name}
        aria-label={home ? segment.name : undefined}
        aria-current={isCurrent ? "page" : undefined}
        className={cn(
          "flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 font-medium transition-colors hover:bg-surface-strong hover:text-foreground",
          isCurrent ? "text-foreground" : "text-muted-foreground",
        )}
      >
        {home ? (
          <House className="size-3.5 shrink-0" />
        ) : (
          <>
            <KindIcon
              kind={segment.kind}
              logo={segment.logo}
              dbType={segment.dbType}
              size={14}
            />
            <span className="max-w-40 truncate">{segment.name}</span>
          </>
        )}
      </Link>
      {hasChoices && <SiblingMenu segment={segment} />}
    </span>
  );
}

function EllipsisCrumb({ segment }: { segment: BreadcrumbSegment }) {
  return (
    <span className="flex items-center">
      <SiblingMenu segment={segment} label="…" />
    </span>
  );
}

function SiblingMenu({
  segment,
  label,
}: {
  segment: BreadcrumbSegment;
  label?: string;
}) {
  const t = useTranslations("shell.crumbs");
  const groups: { name?: string; items: DropItem[] }[] = [];
  for (const it of segment.items) {
    const g = groups.find((x) => x.name === it.group);
    if (g) g.items.push(it);
    else groups.push({ name: it.group, items: [it] });
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={t("switch", { name: segment.name })}
          className={cn(
            "flex shrink-0 items-center rounded-md text-muted-foreground/60 transition-colors hover:bg-accent hover:text-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground",
            label ? "px-1 py-0.5 text-muted-foreground" : "p-0.5",
          )}
        >
          {label && <span className="mr-0.5">{label}</span>}
          <ChevronDown className="size-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="max-h-[70vh] w-56 overflow-y-auto"
      >
        {groups.map((grp, gi) => (
          <React.Fragment key={grp.name ?? gi}>
            {gi > 0 && <DropdownMenuSeparator />}
            {grp.name && (
              <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
                {grp.name}
              </DropdownMenuLabel>
            )}
            {grp.items.map((it) => (
              <MenuRow key={it.id} item={it} />
            ))}
          </React.Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function KindIcon({
  kind,
  logo,
  dbType,
  size = 16,
}: {
  kind: DropItem["kind"] | BreadcrumbSegment["kind"];
  logo?: string | null;
  dbType?: string | null;
  size?: number;
}) {
  if (kind === "app") {
    return (
      <AppLogo logo={logo ?? null} size={size} className="rounded-[4px]" />
    );
  }
  if (kind === "database") {
    return (
      <DatabaseLogo
        type={(dbType ?? "postgres") as DatabaseType}
        logo={logo ?? null}
        size={size}
        className="rounded-[4px]"
      />
    );
  }
  const Icon =
    kind === "folder"
      ? FolderIcon
      : kind === "project"
        ? Boxes
        : kind === "storage"
          ? DatabaseIcon
          : null;
  return Icon ? (
    <Icon
      className="shrink-0 text-muted-foreground"
      style={{ width: size, height: size }}
    />
  ) : null;
}

function MenuRow({ item }: { item: DropItem }) {
  const t = useTranslations("shell.crumbs");
  const icon = (
    <KindIcon kind={item.kind} logo={item.logo} dbType={item.dbType} />
  );
  if (item.current) {
    return (
      <DropdownMenuItem
        disabled
        aria-current="true"
        className="data-[disabled]:opacity-100"
      >
        {icon}
        <span className="truncate">{item.label}</span>
        <span className="sr-only">{t("current")}</span>
        <Check className="ml-auto size-4 text-muted-foreground" />
      </DropdownMenuItem>
    );
  }
  return (
    <DropdownMenuItem asChild className="cursor-pointer">
      <Link href={item.href}>
        {icon}
        <span className="truncate">{item.label}</span>
      </Link>
    </DropdownMenuItem>
  );
}
